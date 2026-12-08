# Portfolio: positions that never go missing

`/portfolio` (your account) and `/w/<address>` (any wallet, read-only) show a
trader's Phoenix account, World positions and Timeout plays. Each source is
read and shown on its own. When one fails, it says so, shows the last copy it
read with that copy's time, and offers a retry. A failed read never becomes an
empty list. An empty list always means the source answered with no positions.

## Sources

| What | Read from | Refreshed | When the read fails |
|---|---|---|---|
| Phoenix positions, margin, live open orders | `GET /v1/trader/state/{owner}`, read from the trader's own browser ([`lib/terminal/account.ts`](../lib/terminal/account.ts)) | Each `traderState` WebSocket nudge, a 20 s poll, and Retry | A read hung past 10 s is abandoned. 429s back off, honouring `Retry-After`. The browser then asks Brace's server copy (`/api/portfolio/state`), and after that falls back to its own saved copy. Positions stay on screen with "Showing all N positions as read at …" and "Retry now". |
| The same, from Brace's server | `GET /api/portfolio/state?owner=` ([`app/_lib/traderState.ts`](../app/_lib/traderState.ts)) | Cached 5 s per wallet; concurrent requests share one read | Serves the last good copy from the past 5 minutes, flagged `stale` with its real `fetchedAt`. With no copy, it answers 502. |
| The browser's saved copy | localStorage `brace.portfolio.v1:<owner>` ([`saved.ts`](../app/_components/portfolio/saved.ts)) | Saved after each fresh read. Keeps 4 wallets, for up to 7 days | Painted while the first read is in flight, labelled "Refreshing from Phoenix…". A copy belonging to another wallet is never used. |
| Market specs for each position | Sent with the page for the markets the server saw. A market opened since is fetched from `GET /api/portfolio/markets?symbols=` | When a position appears in a market the page has no spec for | After 3 failed fetches, or when Phoenix does not list the market, the position shows as a basic card with Phoenix's own figures: side, mode, value, entry, and a market link. It is never hidden. |
| Trade, funding, order and transfer history, PnL | Server reads in [`app/_lib/portfolio.ts`](../app/_lib/portfolio.ts) | Successes are cached 15–30 s. Failures are cached about 5 s, so Retry reads again | Shows the last good copy from the past 30 minutes with "as of" its time, or "could not load" with Retry. |
| World positions | `/api/world/positions` ([`WorldPositions.tsx`](../app/_components/world/WorldPositions.tsx)) | On load, every 60 s, and 4 s after a World fill | Keeps the last list (this tab's session copy) with its time, plus Retry. With no World key it says so. |
| Timeout plays | `/api/timeout/plays` ([`Protection.tsx`](../app/_components/portfolio/Protection.tsx)) | On load, every 60 s while visible, and after a confirmed action | Keeps the last list and says the read failed. Armed plans held in this browser show too. |
| Your other wallets | Each wallet linked at sign-in: the email wallet, a Phantom, a Solflare ([`OtherWallets.tsx`](../app/_components/portfolio/OtherWallets.tsx)) | On load and on Retry | Shows "could not read". Each row has "Show this wallet", so positions held on a wallet that is not active are one tap away. |

A body that is not a trader state for this owner counts as a failed read,
never as an empty account. That covers a wrong `authority`, a missing
`snapshot`, or `subaccounts` that is not an array
(`isTraderState` in [`lib/phoenix/parse.ts`](../lib/phoenix/parse.ts)).
History parsers read a non-array as no rows rather than throwing. Phoenix
answers `404 {"error":"User not found"}` for a wallet it has no user for (a
new or never-used wallet); that reads as no history yet, not as a failure.

## A flat account

An account with no open positions says what happened to the last ones. Under
"No open positions." the Positions tab counts the fills that closed a position
in the last 7 days, sums their realized PnL, and names a liquidation ("Phoenix
liquidated your SOL long on Dec 4 at $56.00"), with a link to Trade history
([`flat-note.tsx`](../app/_components/portfolio/flat-note.tsx)). The page
reads the latest 200 fills. When the oldest of them is still inside the week,
the count reads "at least". Trade history tags a liquidation fill
"Liquidated". Phoenix's order history lists only orders that rested on the
book. A market order fills at once and leaves only its fills, so an empty
Order history next to fills says so and links to Trade history.

A fill's value is its size times its fill price. Phoenix's
`virtualQuoteLotsDelta` is not used for it, because on a close that field is
the position's entry cost: on Dec 8 2026 an account's liquidation fill (0.09
SOL at $56) carried a quote delta of $6.03, while the fill traded $5.04
(`app/_lib/portfolio.test.ts`). Volume (7d) sums these values.

## After a transaction

Closing, reducing, cancelling, depositing, withdrawing or transferring from the
portfolio starts a reconciliation. The card shows "Updating…". A note reads
"Close confirmed on Solana (tx ↗). Updating from Phoenix…". The account is
re-read at 1.2, 3, 6, 10, 16 and 25 s.

The transaction counts as shown once a read's snapshot slot reaches the slot
the transaction confirmed in. A transaction the wallet sent without a known
slot counts as shown on a read at least 3 s later. At that point the note
says "now shows on Phoenix", and the server-read parts of the page (history,
World) refresh. After 30 s the note says Phoenix has not shown it yet and
offers "Read now". The 20 s poll keeps checking.

## Wallet switch

Each owner gets its own live account handle. Switching wallets, from the
sign-in menu or "Show this wallet", saves the new book at once. From that
moment the previous wallet's figures are gone ("Switching to Abcd…wxyz:
reading its positions from Phoenix…"), and the new wallet's page replaces
them when it arrives. One wallet's positions never show under another
wallet's name.

## Each position's links

Every position card links to its market (`/trade/<symbol>`) and has Close,
Reduce 50% and Reduce 25%. Each builds and simulates on the server and is
signed in the owner's wallet. When a release lies ahead, the card also links
to Neutralize, to Hedge (Neutralize opened on the Hedge play,
`play=hedge`), and to Payoffs (the position in the `/hedge` section, every
scenario's payoff).

## Routes

Two read-only routes serve the portfolio. They are internal: not part of
`/api/v1` and not in the OpenAPI spec.

| Route | Answer | Limits |
|---|---|---|
| `GET /api/portfolio/state?owner=<wallet>` | `{ state, fetchedAt, stale }`: Phoenix's raw trader state for that wallet, as Brace's server last read it. `400` for a bad address, `502` when there is no copy | 30 requests a minute per client, `no-store` |
| `GET /api/portfolio/markets?symbols=SOL,ETH` | `{ specs, classes, events, unknown }` for up to 40 symbols. `unknown` lists symbols Phoenix does not list. `400` for bad input | 30 requests a minute per client, `no-store` |

## Tests

- Unit tests (vitest):
  - [`lib/terminal/account.test.ts`](../lib/terminal/account.test.ts): a hung read, the server copy (fresh and stale), the saved copy, another wallet's copy, a malformed 200, Retry past `Retry-After`, a late spec.
  - [`app/_lib/traderState.test.ts`](../app/_lib/traderState.test.ts), [`saved.test.ts`](../app/_components/portfolio/saved.test.ts) and [`figures.test.ts`](../app/_components/portfolio/figures.test.ts): the history and source parsers on malformed answers.
  - [`app/_lib/portfolio.test.ts`](../app/_lib/portfolio.test.ts).
- Playwright: [`e2e/portfolio-robust.spec.ts`](../e2e/portfolio-robust.spec.ts) covers:
  - World and Timeout down
  - a Timeout play on devnet, listed beside the position with its network and play account
  - the browser cut off from Phoenix
  - an older server copy
  - every source down, then Retry
  - Phoenix failing mid-visit
  - a wallet switch
  - a Close that reconciles once Phoenix shows it
  - live orders with Cancel
  - the two routes

  On 2026-12-08 that suite and [`e2e/portfolio.spec.ts`](../e2e/portfolio.spec.ts) passed 31 of 31, desktop and mobile, against a local production build with no keys set.

## Limits

- Phoenix has no devnet. The reconciliation tests mock Phoenix's answers and the send route; they move no funds.
- On 2026-12-08 the plays read (`listPlays`, the read behind `/api/timeout/plays`) ran live against public devnet and found no open Timeout plays: each devnet run closes its play when it finishes. A play row is therefore tested with the route's devnet answer shape, not with a live play.
- The saved copy lives in one browser. A new browser that reaches neither Phoenix nor Brace's server shows "Checking your positions…" with Retry until one answers.
- On `/w/<address>` the cards still offer Close and Reduce. Signing them needs the owner's wallet.
