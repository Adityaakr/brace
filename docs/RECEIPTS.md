# Receipts and the public board (lib/receipts)

Brace's calibration loop: before every scheduled release it quotes modeled
liq odds for **every open position on Phoenix**, publishes the aggregate (the
public board), and after the window it checks each quoted liquidation level
against the realized mark-price path. The running record of quoted versus
realized is the calibration tally at `/calibration`.

```
           T-120 ............ T-30 (window opens) ...... T (release) ...... T+60 (window closes) +3 min
snapshot:  [ first trigger quotes the book; refreshed once at T-65 if older than T-75 ]
receipt:                                                                                   [ settle, then tally ]
```

## How it works

| Step | Source | Calls |
|---|---|---|
| Find every active trader | Phoenix Global Trader Index (on-chain red-black tree; address from `GET /v1/view/exchange/keys`), decoded in `discovery.ts` | 1 REST + 1 RPC |
| Resolve each trader account's owner wallet | `getMultipleAccounts` with a 32-byte `dataSlice` at offset 56 | 1 RPC per 100 traders |
| Read positions, collateral, Phoenix liquidation prices | `GET /v1/trader/state/{owner}` + one `GET /v1/markets/stats/latest` for every mark | 1 per wallet + 1 |
| Quote | `lib/odds` `computeLiqOdds` per position the event moves | CPU only |
| Where the market prices the event (information only) | Kalshi public REST: `KXPAYROLLS`, `KXFEDDECISION`, `KXCPIYOY`, `KXSOLD`, `KXBTCD` | 3-5 |
| Store the snapshot (lines, board, inputs, coverage, I/O stats) | Vercel Blob | 1 write |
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
- Kalshi data is labelled information only; Brace routes nothing to Kalshi.

## Storage

Vercel Blob, **private** store `brace-receipts` (iad1), connected to the
`brace` project (`BLOB_READ_WRITE_TOKEN`). One JSON document per record:

| Key (under `brace/`) | Written by | Size (live book) |
|---|---|---|
| `events/<eventId>/snapshot.json` | snapshot | ~350 KB for ~720 positions |
| `events/<eventId>/receipt.json` | receipt | similar, plus compact paths |
| `calibration.json` | tally | < 5 KB |

Why Blob: three documents per event, written whole by one cron step and never
read-modify-written concurrently, so a key-value document store is all that
is needed. The tally is recomputed from every receipt each time, so retries
and duplicate triggers converge. No schema, no migrations, no connection
pool. Locally, without a token, `.data/` is used; tests use memory.

## Triggers

All triggers call the same idempotent `tick(now)`.

| Trigger | When | Auth |
|---|---|---|
| Vercel Cron (`vercel.json`) | daily at 12:35, 14:40, 18:05, 20:10, 23:00 UTC (placed around 13:30 and 19:00 UTC releases; valid on Hobby, which allows one run per day per job inside its hour) | `CRON_SECRET` (sent by Vercel) |
| GitHub Actions `receipts-cron.yml` | every 10 min, best effort | repo secret `CRON_SECRET`, repo variable `BRACE_URL`; skips until `BRACE_URL` is set |
| Admin | `POST /api/admin/receipts` `{ "eventId", "forceSnapshot"?, "forceReceipt"? }` | `BRACE_ADMIN_TOKEN` or `CRON_SECRET` |
| Terminal | `pnpm receipts tick \| quote <id> \| snapshot <id> \| settle <id> \| calibration` | local env |

A forced snapshot is never taken once the window has opened.

## Operating it

```bash
pnpm receipts quote jobs-2026-12-04     # quote the live book, store nothing, print board + I/O
pnpm receipts snapshot jobs-2026-12-04  # store a snapshot now (local .data/ or Blob with a token)
pnpm receipts settle jobs-2026-12-04    # after the window: receipt + paths
curl -X POST -H "Authorization: Bearer $CRON_SECRET" \
  -d '{"eventId":"jobs-2026-12-04","forceSnapshot":true}' https://<host>/api/admin/receipts
```

## Credits

`discovery.ts` ports the tree walk of `decodeMultiArenaTree` from Ellipsis
Labs' `@ellipsis-labs/rise` SDK (MIT) to read only trader keys.
