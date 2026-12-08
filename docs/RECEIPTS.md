# Receipts and the public board (lib/receipts)

Brace's calibration loop: before every scheduled release it quotes modeled
liq odds for **every open position on Phoenix**, publishes the aggregate (the
public board), and after the window it checks each quoted liquidation level
against the realized mark-price path. The running record of quoted versus
realized is the calibration tally at `/calibration`.

```
           T-120 ............ T-30 (window opens) ...... T (release) ...... T+60 (window closes) +3 min
snapshot:  [ first trigger quotes the book; refreshed once at T-65 if older than T-75 ]
commit:    [ hash of the frozen quotes → Solana memo, retried every tick until confirmed ... ] no send after T-2 min
receipt:                                                                                   [ settle, then tally ]
```

## How it works

| Step | Source | Calls |
|---|---|---|
| Find every active trader | Phoenix Global Trader Index (on-chain red-black tree; address from `GET /v1/view/exchange/keys`), decoded in `discovery.ts` | 1 REST + 1 RPC |
| Resolve each trader account's owner wallet | `getMultipleAccounts` with a 32-byte `dataSlice` at offset 56 | 1 RPC per 100 traders |
| Read positions, collateral, Phoenix liquidation prices | `GET /v1/trader/state/{owner}` + one `GET /v1/markets/stats/latest` for every mark | 1 per wallet + 1 |
| Quote | `lib/odds` `computeLiqOdds` per position the event moves | CPU only |
| Where the market prices the event (information only) | Off by default. Only with `KALSHI_PUBLIC_DISPLAY=1` (Kalshi's written consent): Kalshi public REST `KXPAYROLLS`, `KXFEDDECISION`, `KXCPIYOY`, `KXSOLD`, `KXBTCD` | 0 (3-5 when on) |
| Store the snapshot (lines, board, inputs, coverage, I/O stats) | Brace store (Postgres on Railway) | 1 write |
| Realized path | Phoenix `GET /v1/candles_v2/{symbol}?timeframe=1m`, mark high/low (Phoenix liquidates on mark) | 1 per quoted symbol |
| Receipt + tally | `receipt.ts`: touch per level, Brier, log loss, reliability buckets, expected vs realized touches (event and quiet model), USD-weighted | 1-2 writes |

Discovery covers the whole exchange: no seed list, no "wallets people looked
up" table to maintain. If chain discovery fails, the snapshot falls back to the
wallets in the latest stored snapshot and says so in `coverage.source`.

### What a receipt claims, exactly

- A level is **touched** if the 1-minute **mark** low (longs) or high (shorts)
  reaches the liquidation price Brace quoted, inside the window the odds were
  for (default T-30 to T+60).
- Levels come from Brace's model (`lib/odds`), the same number the user saw.
- Paths with less than 90% minute coverage are flagged and left out of
  scoring.
- "Informative" stats repeat the scores for quotes of at least 1%, so the
  hundreds of near-certain "no" quotes on low-leverage books cannot flatter the
  Brier score.
- Kalshi is not called unless `KALSHI_PUBLIC_DISPLAY=1`; when it is, its data is labelled information only. Brace routes nothing to Kalshi.

## Storage

Since Dec 8 2026, a Postgres database on Railway (project `brace-storage`,
service `Postgres`, PostgreSQL 18), behind the `Store` interface in
`lib/receipts/store.ts` (`lib/receipts/store-pg.ts`). The site stays on
Vercel; the `brace` project reaches the database over Railway's TCP proxy
with TLS, as a dedicated login role `brace_app` (not the superuser). Vercel
env, Production and Preview: `BRACE_STORE=postgres` and `DATABASE_URL`
(sensitive). Every record is one JSON document under a fixed key:

| Key | Written by | Size (live book) |
|---|---|---|
| `events/<eventId>/snapshot.json` | snapshot | ~350 KB for ~720 positions |
| `events/<eventId>/receipt.json` | receipt | similar, plus compact paths |
| `calibration.json` | tally | < 5 KB |
| `events/<eventId>/commitment.json` | commit | < 2 KB: hash, memo, signature, state, blockhash height, block time, earlier attempts |
| `events/<eventId>/commit-lock.json` | commit | the per-event lease (token and time) |
| `events/<eventId>/committed-<sha16>.json` | commit | the committed quotes (content-addressed by their hash) |
| `ops/alerts/<eventId>/<step>.json` | watch | when an ops alert last reached someone |

Alerts, Timeout restore reminders, usage shards and the venue scan use the
same store under their own prefixes (`alerts/`, `timeout/`, `usage/`,
`venue/`).

The table is one row per document: `brace_store(key text COLLATE "C" PRIMARY
KEY, value text, updated_at)`. The value is kept as text, not `jsonb`, so a
committed payload reads back byte for byte as it was hashed. Prefix lists are
a key range on the primary-key index, sorted in the same order as JS `sort()`.
A write is an upsert of the whole document, and a read on any instance sees
the last write, so the commit lease (write, wait, read back) works as it did.
Migrations are ordered in `MIGRATIONS` and run once under an advisory lock,
on a function's first use of the store or with `pnpm store:migrate`. Each
function instance holds at most 3 connections, closed after 20 s idle;
Postgres allows 100, and `brace_app` is capped at 60.

Choosing a backend (`storeBackend`): `BRACE_STORE=postgres|blob|fs` picks
one; without it a `DATABASE_URL` wins, then a Vercel Blob token, then local
files under `.data/`. On Vercel with none of them, the store refuses to
start, and `/api/receipts/<event>/commitment` answers 503. Tests use memory,
and `lib/receipts/store-pg.test.ts` and `commit-pg.test.ts` run against a
real Postgres when `BRACE_TEST_DATABASE_URL` is set (CI starts one).

Why a document store: three documents per event, written whole by one cron
step and never read-modify-written concurrently. The tally is recomputed from
every receipt each time, so retries and duplicate triggers converge.

**Before Dec 8: Vercel Blob.** The private store `brace-receipts` was
suspended once the Hobby plan's Blob limits were reached. It still lists its
57 documents (about 0.97 MB), but every read answers 403, through the SDK
and the CLI alike, so none could be copied. Among them were the Dec 4 jobs
report's snapshot and receipt (1 each), 49 usage shards, 3 alert documents,
the calibration tally and the venue scan. `pnpm store:migrate --from-blob`
copies a readable Blob store into Postgres, should it ever be readable again.

**Cost and limits.** The Railway workspace is on the Pro plan (active,
billed monthly, usage-based). This project is a few MB of Postgres, idle
most of the time (memory is most of the bill), plus a curl container that
runs for seconds every 5 minutes: an estimated $2 to $5 a month, inside the
usage the plan already includes. Two things could interrupt it: the
workspace's billing lapsing or a usage limit being hit (Railway then stops
the services), and the volume filling up (it holds megabytes). Vercel Hobby
limits do not apply to the database.

## Committed on Solana

Before each release the frozen quotes are committed to Solana, so anyone can check they were not edited after the print (`lib/receipts/commit.ts`).

1. **Hash.** The tick hashes the snapshot's quotes and the inputs behind them: event, release, `takenAt`, window, model inputs, every quoted line, market odds. It never includes run-specific fields such as perf or errors. The hash is SHA-256 of canonical JSON: sorted keys, no whitespace, ECMAScript number form (RFC 8785 for this data).
2. **Store.** That JSON goes to `committed-<sha16>.json`.
3. **Memo.** A memo transaction `brace:quotes:v1:<eventId>:<sha256>` is sent, paid and signed by `BRACE_COMMIT_SECRET_KEY`, with a 30k CU limit and a small priority fee (`BRACE_COMMIT_PRIORITY_MICROLAMPORTS`, default 50,000).
4. **One at a time.** A send runs under a per-event lease in the store (write, wait 1.5 s, read back), so overlapping ticks (Vercel Cron, the 10-minute Action, the judging-week runs) send one transaction.
5. **Retry.** A send that is not confirmed within its run stays `sent` until the chain passes its blockhash height; meanwhile nothing new is sent. So does a send whose RPC answer was an error but which the chain does not show as failed. A confirmation whose block time could not be read is asked again on later ticks when only the block time can show it beat the release. Then it is `expired` and the next tick resends. A refreshed snapshot (T-65) is committed again, and the earlier commitment stays in `previous`. Before the cut-off, every tick compares the stored snapshot with the committed one.
6. **Cut-off.** No send starts in the last two minutes before the release, judged on the wall clock right before signing, and rebroadcasting stops a minute before it. After the cut-off the tick only settles the last send, so a memo that lands in the final minutes is recorded. Without the key, the step is skipped.
7. **Counts only before the release.** On confirmation the chain's block time is stored. "Committed on Solana", the "On Solana" chip and the watchdog count a commitment only when that block time is before the release; one that landed after it says so.

**Verifying:**
- **The receipt.** `/r/<event>` shows "Committed on Solana" with the time, the hash and the Solscan link. **Verify** downloads the committed JSON, hashes it in the browser (WebCrypto), and checks it against the memo Solana holds, the block time (before the release) and the fee payer.
- **By hand:**

```bash
curl -s https://<host>/api/receipts/fed-2026-12-09/committed | shasum -a 256
curl -s https://<host>/api/receipts/fed-2026-12-09/commitment?chain=1   # memo, block time, fee payer from Solana
```

**Funding:** a commit costs 5,000 lamports plus about 1,500 lamports of priority fee, so 0.01 SOL covers about 1,500 commitments. The watch route reports the key's address and balance and pages when it holds under 0.002 SOL.

## Watchdog and ops alerts

`GET /api/cron/watch` (`CRON_SECRET`) checks every release from T-3 h to a day after its window (`lib/receipts/watch.ts`):

| Step | Due | Late becomes missed |
|---|---|---|
| snapshot stored | T-55 min | when the window opens (T-30) |
| commitment confirmed for the current snapshot | T-20 min | at the release |
| receipt settled | window end + 20 min | never; the next tick can still settle it |

A late step pages ops once per (event, step, state) per 6 h (`lib/receipts/ops.ts`) and makes the route answer 500, which fails the calling GitHub run and pages from there too. A missed step is final: it pages once per day, and the route answers 500 only on the run whose alert was not already delivered. So one missed Fed commitment does not fail every later CPI run. The ops channels:
- `BRACE_OPS_TELEGRAM_CHAT_ID` with `TELEGRAM_BOT_TOKEN`;
- `BRACE_OPS_WEBHOOK_URL` (Slack or Discord incoming webhook);
- `BRACE_OPS_EMAIL` with Resend.

The response also carries `preflight`: storage, RPC host, commit key address and balance, ops channels, World and the cron secret, each with the problem in words.

## Triggers

All triggers call the same idempotent `tick(now)`.

| Trigger | When | Auth |
|---|---|---|
| Railway cron (service `brace-cron`, project `brace-storage`) | every 5 min: `/api/cron/receipts` and `/api/cron/minute` | `BRACE_SCHEDULER_SECRET` (a Vercel Production env, accepted by every `/api/cron/*` route besides `CRON_SECRET`) |
| Vercel Cron (`vercel.json`) | daily at 12:35, 14:40, 18:05, 20:10, 23:00 UTC (placed around 13:30 and 19:00 UTC releases; valid on Hobby, which allows one run per day per job inside its hour) | `CRON_SECRET` (sent by Vercel) |
| GitHub Actions `receipts-cron.yml` | every 10 min, best effort | repo secret `CRON_SECRET`, repo variable `BRACE_URL`; skips until `BRACE_URL` is set |
| GitHub Actions `judging-week.yml` | dated runs around Dec 8, 9, 10 and 15 2026 releases: tick, then watch; fails and pages ops on a late step or an unreachable site | as above, plus optional `BRACE_OPS_WEBHOOK_URL`, `TELEGRAM_BOT_TOKEN` secrets and `BRACE_OPS_TELEGRAM_CHAT_ID` variable |
| Admin | `POST /api/admin/receipts` `{ "eventId", "forceSnapshot"?, "forceReceipt"? }` | `BRACE_ADMIN_TOKEN` or `CRON_SECRET` |
| Terminal | `pnpm receipts tick \| quote <id> \| snapshot <id> \| settle <id> \| calibration` | local env |

A forced snapshot is never taken once the window has opened.

Why the Railway cron: on Hobby, a Vercel cron fires once a day somewhere
inside its hour, and GitHub delays or drops scheduled runs (on Dec 6 to 8
the "every 10 minutes" receipts Action ran about every 11 hours). A 19:00
UTC release needs its snapshot by 18:05 and its commitment confirmed by
18:40. The Railway service is the `curlimages/curl` image with cron schedule
`*/5 * * * *` (Railway's shortest), restart policy never, and variables
`BRACE_URL` and `BRACE_SCHEDULER_SECRET`. Each run calls both routes in
parallel and logs their HTTP status, and the next run is skipped while one
is still running. Every trigger stays idempotent, so the Vercel crons and
the Actions remain as backups.

## Operating it

```bash
pnpm receipts quote jobs-2026-12-04     # quote the live book, store nothing, print board + I/O
pnpm receipts snapshot jobs-2026-12-04  # store a snapshot now (local .data/, or Postgres with DATABASE_URL)
pnpm receipts settle jobs-2026-12-04    # after the window: receipt + paths
curl -X POST -H "Authorization: Bearer $CRON_SECRET" \
  -d '{"eventId":"jobs-2026-12-04","forceSnapshot":true}' https://<host>/api/admin/receipts
```

## Credits

`discovery.ts` ports the tree walk of `decodeMultiArenaTree` from Ellipsis
Labs' `@ellipsis-labs/rise` SDK (MIT) to read only trader keys.
