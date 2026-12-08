# Judging week runbook (Dec 8–15, 2026)

Every release this week is snapshotted at about T-60, its frozen quotes are committed on Solana before the print, and its receipt settles after the window. Each step has a deadline that pages ops when it is missed. All times UTC.

| Release | T | Snapshot + commit | Snapshot due | Commit due | Receipt after | Receipt due |
|---|---|---|---|---|---|---|
| US trade balance `trade-2026-12-08` | Mon Dec 8 13:30 | 12:30 | 12:35 | 13:10 | 14:33 | 14:50 |
| Fed decision `fed-2026-12-09` | Tue Dec 9 19:00 | 18:00 | 18:05 | 18:40 | 20:03 | 20:20 |
| US CPI `cpi-2026-12-10` | Wed Dec 10 13:30 | 12:30 | 12:35 | 13:10 | 14:33 | 14:50 |
| US PPI `ppi-2026-12-15` | Mon Dec 15 13:30 | 12:30 | 12:35 | 13:10 | 14:33 | 14:50 |

Trade balance and PPI are not on the app-wide macro slate, so they are on the receipts loop only (`lib/receipts/events.ts`). Their dates come from the official calendar rows, and the engine prices them as `other`. Trade moves FX only; with no FX positions open, its snapshot holds zero quotes, and those are still committed.

## What runs

- **`judging-week.yml`.** Dated runs at the times above and a few minutes after each, plus extra runs as GitHub's scheduler can be late. Each run ticks the loop (`/api/cron/receipts`) and then asks the watchdog (`/api/cron/watch`). The run fails, and pages, when a step is late or Brace does not answer.
- **`receipts-cron.yml`.** Every 10 minutes. It does the same tick with no watch.
- **Railway cron (`brace-cron`).** Every 5 minutes since Dec 8 2026: the receipts tick and the minute job. This is the trigger the commit windows rely on.
- **Vercel crons.** Daily at 12:35, 14:40, 18:05 and 20:10. They are imprecise on Hobby.

## Before Monday: what firstmate must set

On the Vercel project (Production):

| Env | Why |
|---|---|
| `CRON_SECRET` (16+ chars) | auth for `/api/cron/*` |
| `BRACE_STORE=postgres` and `DATABASE_URL` (Production and Preview) | snapshots, commitments, receipts: the Railway Postgres in project `brace-storage` ([RECEIPTS.md](RECEIPTS.md#storage)). Set Dec 8 2026 |
| `BRACE_SCHEDULER_SECRET` (16+ chars) | auth for the Railway cron service `brace-cron`, which ticks `/api/cron/receipts` and `/api/cron/minute` every 5 minutes ([RECEIPTS.md](RECEIPTS.md#triggers)). Set Dec 8 2026 |
| `SOLANA_RPC_URL` | a dedicated mainnet RPC; the public one rate-limits |
| `BRACE_COMMIT_SECRET_KEY` | a **new** Solana keypair used only for commitments: the `solana-keygen` JSON array or base58 of its 64 bytes. **Fund it with 0.01–0.02 SOL.** It needs no other permission |
| `BRACE_OPS_TELEGRAM_CHAT_ID` and/or `BRACE_OPS_WEBHOOK_URL` and/or `BRACE_OPS_EMAIL` | where late steps page (Telegram uses the existing `TELEGRAM_BOT_TOKEN`; email uses `RESEND_API_KEY` + `ALERTS_FROM_EMAIL`) |
| `WORLD_API_KEY` | World, Brace's prediction-market venue: the live Up/Down rounds (trade page, landing, Predictions, event pages), the Fed market, Hedge, Floor and positions. Set on Production and Preview. Without it the rounds cards are hidden and the rest say World is off and link world.xyz |
| `BRACE_ATTEST_SECRET` | country attestation and order tokens for World buys |

On GitHub (repository settings):
- variable `BRACE_URL`, the production origin;
- secret `CRON_SECRET`;
- optionally secrets `BRACE_OPS_WEBHOOK_URL` and `TELEGRAM_BOT_TOKEN`, and variable `BRACE_OPS_TELEGRAM_CHAT_ID`, for the page when the site itself is down.

## Check readiness

```bash
curl -s -H "Authorization: Bearer $CRON_SECRET" https://<host>/api/cron/watch | jq .preflight
```

`preflight.ok` is true when storage, the RPC, the commit key, its balance (at least 0.002 SOL) and an ops channel are all in place; `problems` lists what is missing in words. Running the `Judging week releases` workflow by hand (workflow_dispatch) does the same check from GitHub.

## When a page arrives

| Page | Do |
|---|---|
| snapshot late | `curl -X POST -H "Authorization: Bearer $CRON_SECRET" -d '{"eventId":"<id>","forceSnapshot":true}' https://<host>/api/admin/receipts`. This works until the window opens at T-30 |
| commit late | check `preflight.commit` (balance, key). The next tick resends; the admin call above with the same body also commits. After T nothing can be committed |
| receipt late | `curl -X POST ... -d '{"eventId":"<id>","forceReceipt":true}' .../api/admin/receipts` |
| Brace unreachable | the GitHub run link is in the page; check the Vercel deployment |
