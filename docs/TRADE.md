# Trading and Neutralize plays

Brace stays read-only until a trader chooses to act. Neutralize turns a liq-odds
number into a ticket for one position through one event. Every transaction is
built and simulated on the server, shown to the trader, and signed in their own
wallet. Brace holds no keys and sends nothing on its own.

```
/w/<addr>  ──"Neutralize for Jobs"──▶  /w/<addr>/n/<SYMBOL>-<sub>?e=<event>
                                          │  server: account, market, live book, model → TicketSeed (~2 KB)
                                          ▼
                       browser reprices every control change locally (~0.3 ms)
                                          │  "Review cut"
                                          ▼
POST /api/trade/build ─▶ Rise SDK packet + ix ─▶ compile v0 ─▶ simulateTransaction ─▶ BuildResult
                                          │  review panel: fill vs cap, fees, compute, logs
                                          ▼
wallet `solana:signTransaction` ─▶ POST /api/trade/send (allowlist, rebroadcast, confirm)
                                          │
                                          ▼
                     Plan stored in the browser; restore leg armed with its trigger
```

## Plays

| Play | What it does | Executes |
|---|---|---|
| **Timeout** | Reduce-only market cut to a target leverage before the print, and a buy-back after the window. A 0x target ("Flat") closes the whole position and reopens it after. | Yes. The cut is one tap. The restore is armed in the browser and is bounded by what the cut actually filled. |
| **Shield** | Moves free cross margin into an isolated position for the window, then moves it back. No trading fees. | Yes. Both are Phoenix collateral transfers. It is blocked for cross positions or when no cross margin is free. |
| **Hedge** | Buys the event outcome that hurts the position, on World. | Through brace-markets: an in-app wallet signature, or a venue deep link. It is quote-only where the jurisdiction gate says no. |
| **Floor** | Buys a price ladder or touch contract that pays near liquidation. | Same as Hedge. Falls back to a touch contract when no ladder trades. |

The ticket reads top to bottom as a decision (`app/_components/trade/NeutralizeTicket.tsx`, view model in `neutralize.ts`):
- **The risk.** The release (event chips wrap, never clip), its countdown, liq odds through the window now with the band word, the same window on a quiet day, and a distance-to-liquidation track: the 3σ move through the window as a band, liquidation now as a white pin and with the chosen play as a cyan pin. One line reads the odds as a verdict ("Low risk through this print…").
- **The method.** Timeout, Shield, Hedge and Floor as cards, each with one plain sentence, its status and the odds after at the current settings. Status is honest: Timeout is **Devnet-tested** (the sign-once program is not on mainnet; on mainnet each leg is a Phoenix order the trader signs when it is due), Shield is **Isolated only** or **No free margin** when it cannot run, Hedge and Floor are **Live quote**. One card is **Recommended**, with one line of why: Shield when it can run and gets the odds as low as Timeout (full size, no trading fee), else Timeout when there is anything to cut, else Hedge. The why names what moves: the odds when they visibly change, else the worst case and the distance to liquidation.
- **Before → after.** Liq odds through the window, liquidation price and its distance, worst case (a 3σ move plus the play's cost), size held through the print and the all-in cost, every figure from the same `lib/trade/plays.ts` ticket.
- **When.** Cut (or move in, or buy) → print → restore, with the protected span.
- **Advanced** (closed by default): cut and restore timing, the slippage cap, the cost breakdown (Phoenix taker fees, builder fee, price impact from the live book, network, premium), each step with its trigger, and the caveats.
- **One action bar**, pinned: the exact sentence of what happens and when ("Cut SOL to 3x at 1:55 PM ET; restore at 3:00 PM ET. About $0.01 all in.") and the one button (Review the cut, Arm Timeout, Arm Shield, Buy the hedge, or Connect wallet). Hedge and Floor's buy lives here too; their quote legs and region check stay in the body.

In the terminal it opens as a centred modal (two columns from 860 px of dialog width, by container query) and as a bottom sheet under 720 px of viewport.

### Triggers and armed plays

- **Clock triggers:** `now`, *5 or 15 min before the print*, *window end*, *+30 min*, *+2 h*, or *I'll restore myself*.
- **Outcome and odds triggers:** `outcome` (a market resolves a given way) and `odds` (a probability crosses a level) are part of the `Trigger` type and are evaluated by `lib/trade/plans.ts` `triggerReady`.

How armed plays run:
- They live in `localStorage` (`brace.plans.v1`) and stay in sync across tabs.
- The page wakes exactly when the next leg falls due. There is no polling.
- If the tab is in the background, the page raises a system notification.
- The header badge changes to **Sign now** on any page.
- Legs run strictly in order. A failed leg can be retried; any leg can be skipped.
- Finished plans are kept for 24 h.

Because each leg is user-signed, the trader must be online when it fires. The
on-chain Timeout program (brace-timeout, [TIMEOUT.md](TIMEOUT.md)) removes that
limit: the trader signs once and a keeper runs both legs. The program is built and
fork-tested but **not deployed**. Once it is, the Timeout ticket should offer
*Sign once* by building `lib/timeout`'s arm instructions through
`/api/trade/build`, with `TIMEOUT_PROGRAM_ID` added to the relay allowlist.

## Safety

- **Simulate first.**
  - Every transaction is simulated against mainnet before the wallet sees it.
  - If compute use exceeds 90% of the limit, the limit is raised by 30% and the transaction is re-simulated.
  - The Sign button is disabled unless the simulation passed.
  - A review older than 45 s is rebuilt before signing, because the blockhash has gone stale.
- **Slippage caps.**
  - The limit price is `mid × (1 ± cap)`.
  - The default cap is 50 bp and the hard ceiling is `BRACE_MAX_SLIPPAGE_BPS`.
  - If the visible book cannot fill the size inside the cap, the review says so before signing.
- **Reduce-only.** Timeout cuts are reduce-only. The restore is capped at the size that was actually filled (`boundRestore`).
- **Relay: only what Brace built.**
  - `/api/trade/send` only relays signed transactions of at most 1232 bytes.
  - Every program they invoke must be on the allowlist: Phoenix, Compute Budget, Token, Associated Token, Ember, Timeout, Flight when it is enabled, and Lighthouse and Memo (what wallets add).
  - Where `BRACE_ATTEST_SECRET` is set, the build's token is required: the fee payer and every instruction other than a priority fee, a Lighthouse guard or a memo must be the ones Brace built and the trader reviewed (`lib/trade/server/guard.ts`).
  - It is rate-limited to 15 per minute per client. Build is limited to 40 per minute.
- **Errors in words.** Phoenix program errors, transaction errors and log patterns are mapped to plain sentences (`lib/trade/errors.ts`). Raw logs stay one click away.
- **No agent wallet.** Nothing in Brace signs. Tests simulate only (`sigVerify: false`).

## Trade terminal (`/trade/<SYMBOL>`)

A full perps terminal on Phoenix, with Brace's event layer on every surface. Phoenix is the venue: orders are built and simulated by Brace, signed in the trader's wallet and executed on Phoenix's on-chain order book. Brace's own layer sits on top:

- **Event risk deck** (above the market strip, `EventDeck`, built server-side by `app/trade/_lib/deck.ts`):
  - **Next event:** what moves this market next and when, the typical release-minute move for this market, the liq odds of the ticket's own position through it (long and short, isolated, at the ticket's leverage), the same-hour odds with no event, the highest leverage under 1% each side, and a leverage ladder (2x to the market max) showing where the odds cross 1%, 5% and 25%. Consensus and prior, the event page, an alert and the official source.
  - **What the crowd expects:** the best prediction-market venue for the event (a readable shape before a strike ladder, then the deepest book) with its outcomes, the other venues' headlines, and the crowd's price targets for the underlying (SOL, BTC, ETH) with the ticket position's liquidation price against the nearest one. Polymarket and Hyperliquid live; Kalshi only with `KALSHI_PUBLIC_DISPLAY`.
  - **Next 14 days:** every medium and high-impact release that moves this market, with countdown and the ticket's liq odds; pick one to price it in the cards. A quiet fortnight says so. The deck collapses to one line (remembered on this device).
  - The browser prices the ticket's side and leverage through each event with the same engine as the ticket (`computeLiqOdds`, about 0.15 ms per event and side), so the deck follows the slider without a request. The ticket publishes its side and leverage on `ticketIntent` (`lib/terminal/preview.ts`).
- **Header.** Mark, oracle, 24h change and volume, open interest, and funding with its countdown. "Executes on Phoenix · Solana" says where orders go.
- **Chart.** Phoenix candles from 1m to 1d, mark or last. Scheduled releases sit on the time axis. Price lines show entry, liquidation, TP/SL, resting orders and the ticket's would-be liquidation.
- **Book and tape.** Live over Phoenix's WebSocket. Groupable, with base or USD units and depth bars, and your own orders marked. Click a level or print to price the ticket.
- **Ticket.**
  - Cross or isolated margin, leverage up to the market's tier cap, and market, limit or stop/TP-SL orders.
  - Size in USD or base, reduce-only, post-only, TP/SL, and slippage of 0.1, 0.5 or 1%.
  - Live margin, fee and liquidation preview. Cross orders are merged with the open position.
  - Liq odds through the next release, with the quiet-day comparison and the riskiest event this week.
- **Positions, open orders, trade, order and funding history, deposits and withdrawals.** Rows can be closed, cut 50%, given a TP/SL, or neutralized; open orders can be cancelled one at a time or all together. History pages come from Phoenix on scroll.
- **Account.** Equity, available and withdrawable balances, a margin meter, deposit and withdraw, and every armed Neutralize play with its next step. On-chain Timeout plays are included.
- **Neutralize dialog.** The `/w/<addr>/n` ticket opens in place on any position: a centred modal on desktop, a bottom sheet on phones.
- **Signed out.** A saved book (the `brace_book` cookie) shows read-only.

Sign-in is email through Privy (an embedded Solana wallet is created at first sign-in) or a browser wallet connected directly ([WALLETS.md](WALLETS.md)). Every action below is built and simulated on the server, then signed in the trader's wallet through `signWithBrace`.

### Build actions

`POST /api/trade/build` also takes the terminal's actions (`BuildRequest` in `lib/trade/types.ts`):

| Action | What it builds | Simulated CU (mainnet) |
|---|---|---|
| `activate` | Register the trader account. Phoenix co-signs as onboarder; the trader pays rent. | — |
| `deposit` | USDC from the wallet into cross margin. | 35,350 |
| `withdraw` | USDC from cross margin to the wallet. | 101,351 |
| `order`, market | Market order with slippage cap. | — |
| `order`, market + TP/SL | Market order with position triggers attached. | 202,271 |
| `order`, limit | Limit order, optionally post-only. | 207,015 |
| `order`, isolated | New isolated subaccount funded from cross, then the order. | 267,592 |
| `tpsl` | TP/SL on an open position, whole size. | 28,181 |
| `cancel` | Chosen resting orders, or every order on the market. | 77,761 |

Accounts in the "cold" state can place market orders. Limit orders need activation first, and the ticket offers it.

### Routes

| Route | Returns |
|---|---|
| `GET /api/trade/balance?owner=` | `{ owner, usdc, sol }` wallet balances, for the funds dialog. |
| `GET /api/trade/seed?authority=&pos=SYM-n&e=` | `{ seed, events, now }` for the Neutralize drawer. Same seed as `/w/<addr>/n/<pos>`. |

Market data, the trader's account and history come straight from Phoenix's public REST and WebSocket API in the browser; Brace's servers are not on that path.

## Wallets

Sign-in, the account menu, the one signer path and its failure messages are
in [WALLETS.md](WALLETS.md). In short, `lib/wallet/store.ts` is a
provider-free external store that holds the email account's embedded wallet
and a Wallet Standard wallet:
- It works with Phantom, Solflare, Backpack, and any other compliant wallet.
- Discovery (`@wallet-standard/app`) is imported lazily on first use.
- It reconnects silently to the last wallet.
- It follows account changes.
- Pasting an address still works with no wallet at all.

Phones have no extension wallets. On a phone, the connect modal opens the
current page inside Phantom, Solflare or Backpack through their browse universal links
(`lib/wallet/deeplinks.ts`). Wallets that can only sign-and-send are supported:
the leg reports *sent* rather than *confirmed*.

## Configuration

All are optional. The defaults work against public mainnet.

| Variable | Default | Meaning |
|---|---|---|
| `SOLANA_RPC_URL` | public mainnet | RPC for build, simulate, send. Use a private RPC in production. |
| `PHOENIX_API_URL` | `https://perp-api.phoenix.trade` | Orderbook, markets, SOL price. |
| `BRACE_BUILDER_AUTHORITY` | unset | Turns on Flight builder routing: a registered builder's public address. Checked on chain first; an unregistered or inactive builder leaves orders native ([STATS.md](STATS.md#phoenix-builder-fees-flight)). |
| `BRACE_BUILDER_FEE_BPS` | `0` | The ticket's builder fee estimate, 0–10 bp (Flight's cap). Once the on-chain check runs, the registered fee is used. Forced to 0 without an authority. |
| `BRACE_BUILDER_PDA_INDEX`, `BRACE_BUILDER_SUBACCOUNT_INDEX` | `0` | Builder trader account. |
| `BRACE_DEFAULT_SLIPPAGE_BPS` | `50` | Default cap on tickets. |
| `BRACE_MAX_SLIPPAGE_BPS` | `300` | Hard ceiling accepted by `/api/trade/build`. |
| `BRACE_PRIORITY_FEE_MICROLAMPORTS` | `20000` | Priority fee floor. The p75 of recent fees is used when higher. |
| `BRACE_MAX_PRIORITY_FEE_MICROLAMPORTS` | `2000000` | Priority fee ceiling. |

## API

`POST /api/trade/build` returns a `BuildResult` (`lib/trade/types.ts`). The request body is one of:

```jsonc
{ "action": "order", "authority": "<base58>", "symbol": "SOL", "subaccountIndex": 1,
  "side": "sell", "size": 1.5, "reduceOnly": true, "slippageBps": 50 }
{ "action": "transfer", "authority": "<base58>", "fromSubaccount": 0, "toSubaccount": 1, "amount": 250 }
```

The `BuildResult` contains:
- the unsigned base64 v0 transaction and `lastValidBlockHeight`;
- the simulation (ok, CU, humanized error, logs);
- a one-line summary;
- the fill estimate;
- fees;
- Flight routing;
- metrics (`buildMs`, `rpcCalls`, `phoenixCalls`).

`POST /api/trade/send` takes `{ transaction, lastValidBlockHeight }` and returns
one of `{ state: "confirmed" | "failed" | "expired", signature, … }`.

Hedge and Floor use brace-markets' routes:
- `POST /api/markets/quote` with `kinds: ["hedge"]` or `["floor", "touch"]`;
- `POST /api/markets/execute`, which re-quotes, re-gates and checks the price;
- `POST /api/markets/submit` for wallet-signed World transactions;
- `POST /api/markets/attest` for a residence statement.

The client maps a markets `Ticket` to `CoverQuote` in
`app/_components/trade/useCover.ts`. That mapping mirrors `lib/markets/cover.ts`,
which is server-only.

## Tests

| Command | Covers |
|---|---|
| `pnpm test` | Book walking, slippage solve, ticket math against `lib/odds`, plans/triggers, seed, error mapping, RPC retry/backoff, orderbook retry and stale fallback, relay allowlist and the v0 message parser, cover mapping |
| `pnpm test` (`build.fixture.test.ts`) | The whole build path offline: Phoenix REST and Solana RPC replayed from responses recorded on mainnet (`lib/trade/__fixtures__/build`). It checks the simulation, compute, fill vs cap, wire size and the program set. Re-record with `BRACE_RECORD=1`. |
| `pnpm trade:fork` | Starts a surfpool fork of mainnet. A test key that exists only on the fork signs a transaction, and the relay's allowlist + send + confirm loop runs against the fork twice: once for a transaction that lands, and once for one that fails within its deadline. It also builds a real cut on the fork. surfpool 1.0 cannot load Phoenix's mainnet binary (`InvalidProgramForExecution`), so on-chain Phoenix execution is covered by mainnet simulation (below) and by brace-timeout's LiteSVM fork. |
| `BRACE_LIVE=1 pnpm exec vitest run lib/trade/server/build.live.test.ts` | Builds and simulates a real reduce-only cut against a real isolated position on mainnet. Read-only. `BRACE_LIVE_TRADER` picks the wallet. |
| `pnpm bench lib/trade/trade.bench.ts` | Ticket repricing and book walking |
| `pnpm build && pnpm e2e` | Demo ticket on desktop and mobile: reprices locally, Hedge quotes, header wallet button |
