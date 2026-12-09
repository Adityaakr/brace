# Internal stats: volume, traffic, funnel, usage

Brace records every order it builds that a trader signs and lands, and keeps
first-party product analytics, in the same Postgres as receipts (Railway
`brace-storage`). Only the operator can read the totals, through a private
dashboard, a JSON API and a CLI. Nothing on this page is public, and nothing
from it is displayed on the site.

The public `/stats` JSON (relay usage counters, [API.md](API.md#get-stats))
is separate and unchanged.

## Read it

| Where | How |
|---|---|
| Dashboard | `https://bracemarkets.com/stats/internal`: sign in with `BRACE_STATS_PASSWORD` (or the admin or scheduler token). Date presets (7d, 30d, 90d, all) or any from/to range. KPI tiles, daily charts, the funnel, top tables. A session cookie lasts 7 days |
| JSON | `GET /api/admin/stats?from=YYYY-MM-DD&to=YYYY-MM-DD` (or `since`/`until`, `days=N`, `from=all`) for every section; `GET /api/admin/volume?since=&until=` for trading only. Bearer `BRACE_ADMIN_TOKEN`, `CRON_SECRET` or `BRACE_SCHEDULER_SECRET` |
| CLI | `pnpm stats` (everything, last 30 days) or `pnpm volume` (trading only). `--days 7`, `--since 2026-12-01 --until 2026-12-10`, `--all`, `--json`. Token from `BRACE_ADMIN_TOKEN`, `BRACE_SCHEDULER_SECRET` or `CRON_SECRET` in the environment, or `--token-file <path>`; host from `BRACE_STATS_URL` (default bracemarkets.com) |

Days are UTC. A range is capped at 400 days. A report is aggregated in
Postgres and memoised for 60 seconds per range, so refreshing the dashboard
does not re-run the queries.

## What "volume" means

- **Filled notional** is volume. For a Phoenix order it is the sum of
  `|base| × price` of every fill Phoenix reports under the order's
  transaction signature. A World buy fills when it lands, at what the trader
  paid.
- **Submitted notional** is what the order asked for (size × the build's
  price). Both are kept.
- Only rows **confirmed on chain** count. A pending, failed or rejected row
  never adds to a total.
- Trades counts orders and World buys. TP/SL, cancels, deposits, withdrawals,
  activation, transfers and Timeout arms are recorded as their own kinds and
  shown apart (deposits and withdrawals as flows).
- Builder fees earned are filled notional × the builder fee recorded on each
  routed order.

## How an order gets into the log

Every write Brace builds is simulated on the server (`/api/trade/build`,
`/api/timeout/arm`, `/api/world/order`). When the simulation passes, the
build returns a **record tag**: an HMAC (`BRACE_ATTEST_SECRET`) over what was
built (venue, kind, market, side, size, price, notional, order type,
reduce-only, the builder and its fee, the Neutralize play) and is bound to
the wallet and to the transaction's **fingerprint**: its fee payer and its
instructions, without the compute-budget, Lighthouse and Memo instructions a
wallet may add. It is the fingerprint the relay's build token already checks.

Each send path then records the order once its signature is known:

| Path | Recorded when | Status |
|---|---|---|
| Brace's relay (`/api/trade/send`) | The relay confirms the transaction. It checks the tag's wallet and fingerprint against the signed bytes it relayed | confirmed or failed, from the chain |
| A wallet that sends itself (sign-and-send) | The browser reports the signature to `POST /api/trade/record`. The server reads the transaction from the chain and checks: it exists, this is its signature, the tag's wallet paid for and signed it, and its instructions match the build's fingerprint. A bogus or unrelated signature is refused (422) and nothing is stored. Phoenix builds only; one build takes at most four signatures (resends), and a wallet with five unconfirmed reports gets no more chain reads (429) | confirmed or failed; pending if the cluster has not confirmed it within 20 s |
| World (`/api/world/submit`) | Lander accepts the signed order. The tag must name this wallet and the exact order message the `/order` token binds | pending, then confirmed or failed by the reconcile job |

One row per signature (`signature` is the primary key). A relay record and a
report of the same transaction merge: what the relay saw replaces what a
report said, and a verified verdict replaces what an unverified pending
report claimed. A confirmed or failed row is never downgraded.

## The reconcile job

The minute cron (`/api/cron/minute`) runs `reconcileStats`
(`lib/stats/reconcile.ts`) next to its other work:

1. **Pending rows.** One `getSignatureStatuses` call for up to 100 pending
   signatures, the relay's own rows first. World buys become confirmed or
   failed, or failed after 15 minutes unseen. Reported Phoenix rows are
   re-verified against their fingerprint, at most 20 a run, and rejected
   after 15 minutes unseen.
2. **Fills.** Up to 40 confirmed Phoenix orders without a fill read, grouped
   by wallet: one paged `trades-history` read per wallet (three at a time,
   through the shared Phoenix rate limiter), summing each order's fills by
   signature. An order with no fill closes at 0 once the history covers it
   and it is ten minutes old, or after six reads. A failed read (Phoenix busy
   or down) is not counted and never closes an order at 0; the order only
   moves to the back of the queue.
3. **Retention.** Deletes raw events older than 400 days, 5,000 a run, and
   rejected reports after a day.

Every write is one statement per batch (`UPDATE … FROM unnest(...)`), never a
query per row.

**Not attributed yet.** A resting limit order that fills later in another
transaction, and a TP/SL that triggers later, are matched by signature, so
those later maker or trigger fills are not added to the order's filled
notional. Fills of orders placed elsewhere (another front end) are not
recorded. Past trades from before this log were not backfilled.

## Analytics

First party only. No third-party script, cookie or pixel.

- **Events.** `lib/stats/client.ts` queues `pageview`, `wallet_connect`,
  `signin`, `ticket_open`, `order_simulated` / `order_sim_failed`,
  `order_signed`, `order_confirmed` / `order_failed`, `world_buy` and
  `error`, and posts them in batches (at most 25) to `/api/t` every 4 s and on
  page hide. `/api/t` takes 60 batches a minute per client, answers 204 and
  writes one multi-row insert after the response.
- **Visitors.** A random id in `localStorage`, stored only as an HMAC
  (`USAGE_SALT`), first 16 hex. No IP address and no user agent are stored:
  only the device class (mobile, tablet, desktop) and Vercel's country code.
  Bots and automated browsers are dropped.
- **Wallets** are stored only on events after the trader connects one. The
  beacon's wallet is what the browser says, so traffic, funnel and wallet
  counts are as trustworthy as any client analytics; trading totals come only
  from rows verified on chain.
- **Off** for `navigator.webdriver`, Do Not Track and Global Privacy Control.
- **Counters.** Every API route is wrapped by `instrument()`: calls, time and
  4xx/5xx by route, counted in memory and flushed as one upsert at most every
  10 s (`brace_counters`, one row per day, name and key). Brace AI questions
  are counted (successful `ai/chat` calls), never their content.

**Funnel.** Visitors in the range who reached each step: landed → market or
trade view → wallet connected → ticket opened → simulated → confirmed →
filled (a confirmed order whose fill read is above 0). Steps are counted per
visitor and are not strictly ordered.

**Retention.** DAU, WAU and MAU are distinct visitors over the last 1, 7 and
30 days ending on the range's last day. Wallets seen are distinct wallets on
any event or confirmed trade in the range: new if first seen in the range,
returning if seen before it. Repeat traders made more than one trade in the
range.

## Tables

Created by the store's migrations (`lib/receipts/store-pg.ts`, ids 2 to 4).

| Table | Rows | Kept |
|---|---|---|
| `brace_trades` | One per transaction signature: when, wallet, venue, kind, market, side, size, price, notional, order type, reduce-only, play, builder and fee, source (relay or reported), status, slot, fills, fees | Indefinitely; rejected reports one day |
| `brace_events` | One per analytics event: when, name, hashed visitor and session, wallet (if connected), path, referrer host, UTM, device, country, whitelisted props | 400 days |
| `brace_counters` | One per day, name and key: count and total ms | Indefinitely (small) |

## Settings

| Variable | Use |
|---|---|
| `DATABASE_URL` (or `BRACE_DATABASE_URL`) | The Postgres. Without it nothing is recorded and every report says so |
| `BRACE_ATTEST_SECRET` | Signs record tags (already required for World) |
| `BRACE_STATS_PASSWORD` | Dashboard password, 16+ characters. Without it the admin or scheduler token signs in |
| `BRACE_ADMIN_TOKEN`, `CRON_SECRET`, `BRACE_SCHEDULER_SECRET` | Bearer for the JSON API and the CLI |
| `USAGE_SALT` | Salt for visitor hashes |

## Phoenix builder fees (Flight)

Phoenix's Flight program (`F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W`)
lets a front end earn a fee on orders it routes. Brace's side is wired:
setting `BRACE_BUILDER_AUTHORITY` to a registered builder's **public
address** is the only change needed.

- Every market and limit order, isolated or cross, and every TP/SL is
  wrapped by Flight. Post-only orders stay native, so they carry no builder
  fee.
- Before routing, the server reads the builder's on-chain BuilderState
  (one `getAccountInfo`, cached 10 minutes). If the address is not
  registered, not active, or its trader account does not match, orders go
  straight to Phoenix with no fee, and the log says why. A typo in the
  setting cannot break trading.
- The fee is the one registered on chain (0 to 10 bp, Flight's cap), not the
  environment value. `BRACE_BUILDER_FEE_BPS` only matters for display before
  the first check.
- Each order's builder and fee are recorded in `brace_trades`, and the
  dashboard totals builder fees earned.

**To turn it on:**

1. Choose the fee wallet. It needs a Phoenix trader account: activate
   Phoenix for it once (on Brace's portfolio page or phoenix.trade) and leave
   a little SOL for fees.
2. Check it: `pnpm flight:builder status <ADDRESS>`.
3. Register it as a builder, once. Registration is self-serve and must be
   signed by that wallet: `pnpm flight:builder register <ADDRESS> --fee-bps <0-10>`
   simulates the transaction and prints it unsigned for the wallet to sign;
   with `--keypair <path> --send` it signs and sends from a local keypair
   file. Run `status` again: it should say `live: true`.
4. In Vercel (Production), set `BRACE_BUILDER_AUTHORITY=<ADDRESS>`, and
   `BRACE_BUILDER_FEE_BPS` to the registered fee for the ticket's estimate.
   Set `BRACE_BUILDER_PDA_INDEX` / `BRACE_BUILDER_SUBACCOUNT_INDEX` only if
   the builder uses a trader account other than the default 0/0.
5. Redeploy. New orders carry the builder; `pnpm volume` shows the fees.

`pnpm flight:builder fee <ADDRESS> --fee-bps N` changes the fee later.

## Tests and measurements

- `lib/stats/trades.test.ts`: record tags, on-chain verification with real
  signed transactions (wrong wallet, changed instructions, a signature that is
  not the transaction's, wallet-added Lighthouse guards, lookup tables), the
  record route's answers (400, 403 for a forged or World tag, 422 with nothing
  stored, 202, 200, 429 past four signatures a build), relay and World logging.
- `lib/stats/stats.pg.test.ts` (with `BRACE_TEST_DATABASE_URL`): one row per
  signature, no downgrade, the relay replacing a report, the per-wallet cap,
  concurrent writes, every report section on seeded
  data, counters adding across flushes, the reconcile job (World statuses,
  fills per wallet, a second run with nothing to do, a failed read), retention.
- `lib/stats/events.test.ts`: beacon validation (prop values are plain ASCII, so the reports' JSON reads cannot fail), bots, hashing, auth, counters,
  ranges. `lib/trade/server/flight.test.ts`: the builder check on a real
  mainnet BuilderState. `lib/trade/server/actions.test.ts`: routed orders
  carry the builder, post-only does not.
- `lib/stats/stats.bench.ts`: batched writes and the reconcile against the
  row-at-a-time version ([PERF.md](PERF.md#internal-stats-batched-writes-and-one-phoenix-read-per-wallet-dec-10-2026--brace-volume-log)).
