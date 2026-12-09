# Integrations: Phoenix, World, wallets and odds data

Brace is built on two venues, both on Solana:

- **Phoenix** executes perps: positions, orders, margin moves.
- **World** ([world.xyz](https://world.xyz)) executes event markets and Up/Down
  rounds. The Hedge and Floor plays buy there.

Traders sign in by email through Privy, which creates an embedded Solana
wallet, or connect Phantom, Solflare or another Wallet Standard wallet
directly. Every transaction is signed in that wallet, through one signer path.

Brace also reads other sources for odds data, the crowd's liq odds and a
wallet's positions elsewhere: Jupiter Prediction Markets, Polymarket and
Hyperliquid outcome markets, plus Jupiter Perps positions read-only. They are
**data only**. Nothing is bought on them. World is shown first wherever it
lists the same question, and in the crowd strip World's line replaces the
duplicate.

This page maps Brace's trading, wallet and data integrations. Alerts
(Telegram, Resend, web push) and Brace AI's model are covered in
[MARKETS.md](MARKETS.md) and [AI.md](AI.md). For each integration this page
gives what the product uses it for, where the code is, how data and signatures
flow, what happens when it fails, and how it was tested, with the file,
function, test or proof behind each statement. The partner docs go deeper:
[PHOENIX.md](PHOENIX.md), [WORLD.md](WORLD.md), [DATA.md](DATA.md),
[TRADE.md](TRADE.md), [TIMEOUT.md](TIMEOUT.md),
[ONCHAIN-PROOF.md](ONCHAIN-PROOF.md) and [SECURITY.md](SECURITY.md).

The code was read from `main` on Dec 8, 2026. Live checks are dated where they
appear.

## At a glance

| Partner | Role in Brace | Brace signs anything? | Main code | Tested by |
|---|---|---|---|---|
| **Phoenix** (perps) | Venue: positions, markets, books, orders, margin moves; the whole venue read from chain | No. The trader's wallet signs every order | `lib/phoenix`, `lib/trade`, `lib/terminal`, `lib/receipts/discovery.ts` | Unit tests in `lib/phoenix`, `lib/trade`; 13/13 mainnet simulation checks, nothing sent ([ONCHAIN-PROOF.md](ONCHAIN-PROOF.md#phoenix-on-mainnet-simulated-only)); e2e |
| **World** (world.xyz, prediction markets) | Venue: Up/Down rounds, the Fed market, Hedge and Floor, World-first odds | No. The trader signs; World's Lander co-signs | `lib/world`, `app/api/world`, `app/_components/world` | Unit tests in `lib/world`; e2e gated on `/api/world/status`; **not tested on chain** |
| **Privy** | Email sign-in and an embedded Solana wallet | No. The trader approves in Privy's screen | `lib/auth`, `app/_components/auth` | Devnet signatures from an embedded wallet ([WALLETS.md](WALLETS.md#verified-on-devnet-dec-8-2026)); not in CI, which has no Privy app id |
| **Phantom, Solflare, Backpack** and any Wallet Standard wallet | Browser wallets, connected directly | No | `lib/wallet/{store,signer,account}.ts` | Unit tests in `lib/wallet`; `e2e/wallet-connect.spec.ts` with scripted wallets that sign; devnet signatures |
| **Timeout** (Brace's Solana program) | Sign-once cut and restore of a Phoenix position through Phoenix's delegated orders | Only the keeper's crank (permissionless) | `programs/timeout`, `lib/timeout` | Rust unit, property and fork tests on Phoenix's mainnet binary; devnet runs 19/19 |
| **Jupiter Prediction Markets, Polymarket, Hyperliquid** | Odds data only, never bought | No | `lib/crowd` | `lib/crowd/*.test.ts` |
| **Solana RPC and the Memo program** | Blockhash, simulation, sending, confirmation; quote commitments | Brace's own commit key, for memos only | `lib/trade/server/rpc.ts`, `lib/receipts/commit.ts` | `lib/receipts/commit.test.ts`; devnet run R1 |

## Rules every integration follows

- **No user key, anywhere.** User transactions are built on the server and
  signed in the browser. The server holds two keys of its own: the receipts
  commit key (`BRACE_COMMIT_SECRET_KEY`, memos only, `lib/receipts/commit.ts`)
  and the Timeout keeper key, which is loaded only by
  `scripts/timeout-keeper.ts` and other scripts. No `app/` route runs the
  keeper.
- **Phoenix: simulate first.** `buildTransaction` in
  `lib/trade/server/build.ts` simulates the exact bytes the wallet will sign.
  `signAndRelay` in `lib/trade/client.ts` refuses to sign a build whose
  simulation failed.
- **World: Brace relays only what it issued.** `/api/world/submit` checks a
  two-minute HMAC token bound to the message hash and the wallet, then the
  wallet's ed25519 signature, before calling World's Lander
  (`inspectWorldSigned` in `lib/world/land.ts`). A message the wallet changed
  is relayed only if it is World's order, unchanged, plus a priority fee,
  Lighthouse guards or a memo (`walletChangesFrom`;
  [WORLD.md](WORLD.md#wallets-that-change-the-order)).
- **The relay sends only what Brace built.** `/api/trade/build` returns a
  build token: an HMAC (`BRACE_ATTEST_SECRET`) over the fee payer and every
  instruction (program, accounts, data) and the relay mode, valid 5 minutes.
  `/api/trade/send` requires it and recomputes it from the signed bytes, so a
  changed instruction, account, amount or fee payer is refused
  (`lib/trade/server/guard.ts`). What wallets add when they sign is allowed:
  compute-budget instructions (a priority fee), Phantom's Lighthouse guard
  checks, memos, a fresh blockhash, and lookup tables, which are resolved on chain
  first. Every program must also be in `ALLOWED_PROGRAMS`
  (`lib/trade/server/send.ts`): Phoenix, Timeout, ComputeBudget, Token,
  Associated Token and Ember, plus Flight or the devnet stub venue when they
  are configured, and Lighthouse and Memo. Without `BRACE_ATTEST_SECRET` (local
  builds, CI) no token is issued and the allowlist is the whole check, with
  at least one Brace instruction required; production without the secret
  sends nothing (HTTP 503). A refusal names the program the wallet added and
  says nothing was sent.
- **Venues and odds data stay separate.** Users trade on Phoenix and World
  only. Jupiter, Polymarket and Hyperliquid are labelled "Odds data"
  in the UI (`app/e/[event]/page.tsx`, `app/predictions/page.tsx`). Kalshi is off unless
  `KALSHI_PUBLIC_DISPLAY=1` (`lib/crowd/config.ts`, `lib/markets/registry.ts`).
- **Server secrets stay on the server.** `WORLD_API_KEY` is read in
  `lib/world/config.ts` and `lib/markets/registry.ts`. Only server code sends
  it as `x-api-key`: `lib/world/client.ts`, `lib/world/stream.ts` and
  `lib/markets/world/provider.ts`. The browser talks only to `/api/world/*`
  and `/api/markets/*`.
- **Every integration renders without its key.** With no `WORLD_API_KEY`, no
  World call is made and every page still renders. CI runs e2e without the key
  (see [World without a key](#world-without-a-key)).

## Wallets: Privy, Phantom, Solflare

[WALLETS.md](WALLETS.md) is the full reference. This section is the summary.

### Connect

```mermaid
flowchart LR
  U["Trader"] --> M["Brace connect modal"]
  M -->|email, when NEXT_PUBLIC_PRIVY_APP_ID is set| P["Privy: six-digit code by email"]
  P --> E["Privy embedded Solana wallet,<br/>created at first sign-in"]
  M -->|wallet| WS["Wallet Standard, connected directly<br/>Phantom · Solflare · Backpack · any Solana wallet"]
  M -->|phone without an extension| DL["Open Brace in Phantom, Solflare<br/>or Backpack's in-app browser"]
  DL --> WS
  E & WS --> A["lib/wallet/account.ts<br/>the signing wallet, network, balances"]
  A --> S["signWithBrace(tx, { owner })<br/>lib/wallet/signer.ts"]
```

- **Email (Privy, `@privy-io/react-auth`).**
  - `LOGIN_METHODS` is `["email"]` (`lib/auth/config.ts`), and
    `NEXT_PUBLIC_PRIVY_APP_ID` turns it on.
  - `PrivyBridge.tsx` creates a Solana embedded wallet for every user
    (`createOnLogin: "all-users"`), with Ethereum off. The key stays in
    Privy's iframe, and the trader approves each transaction in Privy's
    confirmation screen.
  - The SDK loads only when someone opens the connect modal or already has a
    session (`AuthIsland.tsx`).
  - A failure inside Privy's SDK turns off email sign-in for that page view.
    Browser wallets keep working.
- **Phantom, Solflare, Backpack and any Wallet Standard wallet.**
  - These connect directly from the same modal (`standard:connect`, through
    `lib/wallet/store.ts`), not through Privy.
  - On a phone without a wallet extension, the rows open Brace inside that
    wallet's own browser (`lib/wallet/deeplinks.ts`).
- **Without a Privy app id**, the modal offers wallets only.
- **Several wallets.** A trader can hold an email account and a browser
  wallet. The account menu's **Signing wallet** picks the one that signs.

### The single signer path

Every user signature goes through `signWithBrace(tx, { owner })` in
`lib/wallet/signer.ts`. Its callers:

| Flow | Caller | After signing |
|---|---|---|
| Phoenix order, cancel, TP/SL, deposit, withdraw, margin move, Timeout legs | `signAndRelay` in `lib/trade/client.ts` | `POST /api/trade/send` |
| World Hedge, Floor, Up/Down | `useWorldCover.ts` | `POST /api/world/submit` |
| Fallback cover (Hedge with no World event mapping, Floor on an asset without rounds) | `useCover.ts` | `POST /api/markets/submit`, which also relays to World's Lander |
| Test signing (account menu) | `lib/wallet/check-client.ts` | `POST /api/wallet/check`, which relays only its own one-memo transaction |

Before the wallet is asked, `preflight` checks four things:

- a wallet is connected;
- it is the account's owner;
- it supports Brace's network (`NEXT_PUBLIC_TIMEOUT_NETWORK`,
  `lib/wallet/network.ts`);
- it can sign, and when a balance is known it holds at least 0.00002 SOL
  (`MIN_FEE_SOL`).

A wallet that does not answer in 120 s is given up on (`SIGN_TIMEOUT_MS`).
Every failure becomes one `SignerError` code with a message and a next step
(`lib/wallet/errors.ts`). The codes are `rejected`, `wrong-wallet`,
`wrong-network`, `insufficient-sol`, `expired-blockhash`, `locked`, `timeout`,
`no-wallet` and `unsupported`.

The server side backs this up:

- `/api/trade/send` refuses bytes signed by another key (`WRONG_SIGNER`,
  `checkSignatures` in `lib/trade/server/send.ts`).
- `/api/world/submit` verifies the wallet's ed25519 signature against the
  order it issued.

**Tested.**

- Unit tests:
  - `lib/wallet/errors.test.ts`: error classification
  - `lib/wallet/signer.test.ts`: the checks before signing
  - `lib/wallet/check.test.ts`: the Test signing relay's validation
  - `lib/wallet/store.test.ts`
- `e2e/wallet-connect.spec.ts`, desktop and phone, with scripted Wallet
  Standard wallets named Phantom and Solflare. They sign with a real Ed25519
  key (`e2e/fixtures/mock-wallet.ts`). The spec covers connect, switch, a
  declined switch, reload, disconnect and phone deeplinks. It also covers a
  portfolio Close that is declined then relayed, refused for no SOL before the
  wallet is asked, and refused for a wallet that does not own the account.
  The relay and balances are mocked, and the suite runs without a Privy app
  id, as CI does.
- Devnet: Test signing landed from a scripted Phantom, a scripted Solflare
  and an email account's embedded wallet, both from the menu and inside a
  modal dialog (Dec 8, 2026). The four signatures are in
  [WALLETS.md](WALLETS.md#verified-on-devnet-dec-8-2026).
- Email sign-in needs a real inbox and an allowed origin, so CI does not run
  it.

## Phoenix: the perps venue

### Reads

Most server reads go through `fetchJson` in `lib/receipts/io.ts`. The
exceptions are the order-book and mark-price reads for orders, which use their
own fetch in `lib/trade/server/phoenix.ts`. `fetchJson` gives:

- **Retries.** A timeout, jittered retries on 408, 425, 429 and 5xx, and
  `Retry-After` honoured (capped at 10 s).
- **Rate limit.** A per-host token bucket (`HostLimiter`) holds
  `perp-api.phoenix.trade` to 1.5 requests/s with a burst of 6. A 429 pauses
  the whole host.
- **Priority lane.** Trader-state reads (`lib/phoenix/trader.ts`,
  `app/_lib/traderState.ts`) take the next token ahead of cache fills, so a
  visitor's own account is not queued behind background work.

| Data | Phoenix endpoint | On failure | Code |
|---|---|---|---|
| Markets | `GET /v1/view/exchange/markets` | Last good list, else the bundled `markets-snapshot.json`; never throws | `lib/phoenix/markets.ts` |
| Trader state | `GET /v1/trader/state/{owner}` | A copy up to 5 min old, flagged `stale` | `lib/phoenix/trader.ts` |
| Stats | `GET /v1/markets/stats/latest` | Last good copy, else `null`; 30 s cooldown | `lib/phoenix/stats.ts` |
| Candles, fills | `GET /v1/candles_v2/{symbol}`, `/v1/trades/{symbol}/fills` | Stale copy for a bounded time | `lib/phoenix/marketdata.ts` |
| Order book (for orders) | `GET /v1/view/orderbook/{symbol}` | Last good book up to 10 s old | `lib/trade/server/phoenix.ts` |
| Volatility | 1m and 15m candles to an EWMA | After a 4 s budget, the configured vol, labelled as such | `lib/phoenix/vol.ts` |
| Live book and tape (browser) | `wss://perp-api.phoenix.trade/v1/ws` | Reconnects; the page keeps the last state | `lib/terminal/feed.ts` |

When Phoenix cannot be read, pages show the read time of the copy they hold
or an empty state with a retry. They never show invented data
(`app/_lib/traderState.ts`, `app/_lib/portfolio.ts`).
`GET /api/v1/wallet/{address}` returns `stale: true`, or 502 `upstream`.

**The whole venue, from chain.** `discoverActiveAuthorities` in
`lib/receipts/discovery.ts` lists every Phoenix trader with no wallet list:

1. It reads the Global Trader Index address from `/v1/view/exchange/keys`.
2. It fetches the index by RPC and checks that Phoenix owns it.
3. It decodes the tree (`decodeGtiTraderKeys`, a port of Rise's
   `decodeMultiArenaTree`).
4. It resolves owners with `getMultipleAccounts`, reading a 32-byte
   `dataSlice` at offset 56.

`scanVenue` and `refreshVenueRisk` in `lib/phoenix/venue.ts` price every
position on top of that. The scan feeds `/board`, receipts and
`GET /api/v1/venue/risk`, which answers 202 "warming" until a scan exists.

### Trade a Phoenix perp

```mermaid
sequenceDiagram
  autonumber
  actor T as Trader's wallet
  participant UI as Ticket (useLeg)
  participant B as POST /api/trade/build
  participant PX as Phoenix (Rise SDK, API)
  participant RPC as Solana RPC
  participant S as POST /api/trade/send
  UI->>B: action, market, side, size, slippage cap
  B->>PX: Live book, then Rise instructions<br/>(reduce-only when cutting)
  B->>RPC: Priority fee (p75), blockhash
  B->>RPC: simulateTransaction on the exact v0 bytes
  B-->>UI: Unsigned tx, simulation, fees, lastValidBlockHeight
  Note over UI: Sign stays disabled unless the simulation passed
  UI->>T: signWithBrace(bytes, owner)
  T-->>UI: Signed bytes
  UI->>S: Signed bytes
  S->>S: Size, program allowlist, build token (instructions as built), every signature checked
  S->>RPC: sendTransaction (skipPreflight), rebroadcast every 3 s
  S-->>UI: confirmed, failed or expired, with the Solscan link
```

**Build** (`buildTransaction` in `lib/trade/server/build.ts`, plans in
`lib/trade/server/actions.ts`):

- **Client.** One `createPhoenixClient` from `@ellipsis-labs/rise` 0.12.1 per
  server instance (`lib/trade/server/phoenix.ts`).
- **Market orders** walk the live book against the slippage cap. The default
  is 50 bps and the hard maximum 300 bps (`lib/trade/config.ts`). They are
  built with `buildMarketOrderPacket` and `buildPlaceMarketOrder`. A cut sets
  `OrderFlags.ReduceOnly`. Orders on isolated positions use Phoenix's HTTP
  instruction API.
- **Other actions.** Limit and post-only orders, cancel, TP/SL
  (`placePositionConditionalOrder`), collateral transfer between cross and
  isolated, deposit and withdraw (through Ember, Phoenix's USDC wrapper), and
  account activation (`/v1/exchange/build-register-ixs`, relayed through
  Phoenix's onboarding endpoint).
- **Compile and simulate.** The trader is the fee payer of a v0 message, held
  to the 1,232-byte packet limit, with compute-budget instructions and a
  priority fee at the recent p75, between a floor and a ceiling (`rpc.ts`).
  `simulateTransaction` runs with `sigVerify: false` and
  `replaceRecentBlockhash: false`, so it tests the bytes the wallet will sign:
  - `BlockhashNotFound` is retried once after 600 ms.
  - Compute above 90% of the limit raises the limit 1.3× and simulates again.
- **Rate limits.** A Phoenix 429 becomes 503 `upstream_busy`.
  `/api/trade/build` allows 40 requests a minute, `/api/trade/send` 15.

**Builder fees (Phoenix Flight).** Off unless the deployment sets
`BRACE_BUILDER_AUTHORITY`. `readTradeConfig` in `lib/trade/config.ts`:

- routes orders through Flight whenever an authority is set
  (`flightEnabled`);
- takes the fee from `BRACE_BUILDER_FEE_BPS`, clamped to 0–10, and forced to 0
  without an authority.

The SDK applies Flight to order builds (`flight:` in `createPhoenixClient`),
and the relay then also allows the Flight program. Post-only orders stay
native. Before routing, `effectiveTradeConfig` (`lib/trade/server/flight.ts`)
reads the builder's BuilderState on chain (cached 10 minutes): an address that
is not a registered, active builder whose trader account matches leaves
orders native with no fee, and the registered fee replaces the environment's.
`.env.example` does not set an authority, so a default deployment sends orders
straight to Phoenix with no builder fee. Registering a builder and turning
fees on: [STATS.md](STATS.md#phoenix-builder-fees-flight).

**Trade log.** Every build that simulates returns a record tag bound to the
wallet and the transaction's instructions; the relay, `/api/trade/record`
(sign-and-send wallets, verified on chain) and `/api/world/submit` log the
order by signature, and the minute cron reads fills back from Phoenix
([STATS.md](STATS.md)).

**Tested.**

- Unit tests: `lib/trade/server/{build,send,actions,phoenix,rpc}.test.ts`,
  `lib/trade/{errors,plays,plans,book}.test.ts` and
  `lib/phoenix/{trader,resilience,swr,vol,venue}.test.ts` (the market-list
  fallbacks are in `resilience.test.ts`).
- Recorded-response replays: `build.fixture.test.ts`.
- Opt-in live and fork tests: `BRACE_LIVE=1`, `BRACE_FORK_RPC`.
- `pnpm onchain:phoenix-sim` runs 13 checks on mainnet through the same code
  as `/api/trade/build`, signing and sending nothing. All 13 passed on Dec 8,
  2026 ([ONCHAIN-PROOF.md](ONCHAIN-PROOF.md#phoenix-on-mainnet-simulated-only)):
  - 9 actions simulated successfully;
  - 3 were expected refusals for a wallet with no SOL, each with a specific
    sentence;
  - 1 order over the slippage cap was refused before it was built.
- e2e: `e2e/terminal.spec.ts`, `e2e/portfolio.spec.ts`,
  `e2e/portfolio-robust.spec.ts`.
- Not tested: Phoenix has no devnet, so no Phoenix transaction has landed from
  these tests ([Not tested](ONCHAIN-PROOF.md#not-tested-and-why)).

## World: the prediction-market venue

World ([world.xyz](https://world.xyz)) lists markets whose outcomes are Solana
tokens. Brace reads them live, shows them before the odds data, and buys them
in the trader's own wallet. Winning
outcomes settle in **CASH**, World's settlement token
(`CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH`, 6 decimals). Brace's hedges
pay in USDC, and World routes USDC → CASH → outcome (`lib/world/config.ts`).

### Where World appears

| Surface | What | Code |
|---|---|---|
| `/trade/{SOL,BTC,ETH,HYPE,XRP}`, landing `/#world`, `/predictions` | The open 5-minute, 15-minute and 1-hour **Up/Down rounds**, with live odds; Up or Down opens the market view | `WorldRounds.tsx`, `lib/world/updown.ts` |
| A dialog on any World pick, and `/world/<market>` | The **market view**: countdown, price to beat, live price line, past rounds, order book with depth, fills, rules, the buy ticket and Brace AI's summary | `app/_components/world/market/`, `lib/world/view.ts`, `GET /api/world/market/<ticker>` |
| `/predictions` | The **World markets** board: live markets by World category, each with "Trade on World"; the odds data below as "Also priced on other venues" | `app/predictions/page.tsx`, `WorldBoard.tsx`, `lib/world/board.ts` |
| Event pages `/e/[id]`, landing event cards | World's market first (each Fed bracket opens its market view, with the hedge for a long and a short named), then the odds data | `app/e/[event]/page.tsx`, `WorldOdds.tsx`, `WorldBrackets.tsx`, `worldFor()` in `app/_lib/home.ts` |
| Neutralize **Hedge** | The Fed bracket that hurts the position (`WXFEDTARGET-{YY}{MON}`) | `lib/world/events.ts`, `lib/world/hedge.ts`, `lib/world/cover.ts` |
| Neutralize **Floor** | The release hour's `WX{ASSET}60M` round: Down for a long, Up for a short | the same |
| Order ticket, "Fix my odds" | World cover for the position the order leaves | `WorldFix.tsx` |
| "What the crowd expects" strip | World's live economics, crypto and finance markets first, then odds data World does not list | `lib/world/ticker.ts`, `worldTicker()` in `app/_lib/home.ts` |
| Portfolio | The wallet's World positions | `WorldPositions.tsx`, `GET /api/world/positions` |
| Brace AI | `get_world_markets` | `lib/ai/tools.ts` |

### Client

`WorldClient` in `lib/world/client.ts` talks to three hosts:

| Host | Default | Used for |
|---|---|---|
| Metadata | `api.world.xyz` | Events, markets, books, positions, history, rounds |
| Order | `quote-api.world.xyz` | `/order`: the quote, and with a wallet, the unsigned transaction |
| Lander | `lander.world.xyz` | JSON-RPC `sendTransaction`: World co-signs and lands the order |

- **Overrides** (`lib/world/config.ts`) must be https. `http://localhost` is
  accepted only outside production, for the mock, and `*.workers.dev` hosts
  are refused.
- **Reads** use the shared `HttpClient` (`lib/markets/http.ts`): 5 s timeout,
  2 retries, and a breaker that opens after 5 failures for 30 s. Per-read
  caches run from 2 s (books) to 60 s (probability history).
- **Order and Lander calls** time out at 8 s and retry only on 429, 5xx or a
  network error.
- **Prices.** `lib/world/stream.ts` keeps one upstream websocket per server
  instance (`wss://api.world.xyz/api/v1/ws`, channel `world_prices`, with the
  key in the header). It fans changed ticks out to browsers over SSE at
  `GET /api/world/stream`.
- **Parsing** (`lib/world/parse.ts`). Prices are kept only inside (0, 1),
  amounts are 6-decimal base units, and Chainlink prices are in 1e-11 USD.

### Hedge with World

```mermaid
sequenceDiagram
  autonumber
  actor T as Trader's wallet
  participant UI as World ticket (useWorldCover)
  participant API as Brace /api/world/*
  participant G as Region gate (lib/markets/geo.ts)
  participant W as World Order API
  participant L as World Lander
  participant RPC as Solana RPC
  loop every 5 s while open
    UI->>API: POST /quote (kind, event, side, payout)
    API->>G: IP country and attested residence
    API->>W: Quote, no wallet
    API-->>UI: Price, size, payout (stale after 15 s)
  end
  UI->>API: POST /order with the wallet
  API->>G: Gate again (403 if restricted)
  API->>W: Re-quote for this wallet
  W-->>API: Unsigned v0 transaction (USDC in, outcome out)
  API->>API: 409 if the market or price moved past slippage
  API-->>UI: Transaction and a 2-minute HMAC token
  UI->>T: signWithBrace(bytes, owner)
  T-->>UI: Signed bytes
  UI->>API: POST /submit
  API->>G: Gate again
  API->>API: Token, World's order (plus only what wallets add),<br/>ed25519 signature, only World's slot empty
  API->>L: sendTransaction (World co-signs)
  L->>RPC: Land
  loop every second, up to 75 s
    UI->>API: GET /confirm
    API->>RPC: Block height, signature status
  end
  API-->>UI: Confirmed, failed or expired, with the Solscan link
```

- **Quote** (`worldCover` in `lib/world/cover.ts`). A quote needs no wallet.
  The size is the margin at risk through the release
  (`Ticket.worstCaseWithout` in `lib/trade/plays.ts`), capped at the
  top-of-book size (`sizeCover` in `lib/world/hedge.ts`). The Hedge buys YES
  on the bracket `defaultBracket` picks:
  - for a long, the most hawkish priced bracket above the favourite;
  - for a short, the likeliest bracket below it.
- **Order** (`app/api/world/order/route.ts`). The server re-quotes with the
  wallet, so World builds the transaction. Brace does not simulate World's
  transaction. The token is `<expiry>.<sha256 of the message>.<HMAC>` under
  `BRACE_ATTEST_SECRET` (`lib/world/land.ts`, `lib/markets/attest.ts`).
- **Submit** (`app/api/world/submit/route.ts`). The route checks the request
  with `inspectWorldSigned`, then calls Lander with `skipPreflight`. Once
  relaying has started, any error answers `send-unknown` with the expected
  transaction id, so the browser can still confirm it by id.
- **Confirm** (`confirmOnce` in `lib/world/land.ts`) runs on Brace's RPC:
  block height first, then signature status with transaction history. A
  transaction seen in a block is never reported as expired.
- **One buy at a time.** The ticket state is page-wide
  (`useSyncExternalStore` in `useWorldCover.ts`). While a send is unresolved,
  every World ticket shows "Not confirmed yet" with **Check again**
  ([WORLD.md](WORLD.md#buying)).

**Region gate.** `gate()` in `lib/markets/geo.ts` requires three things:

- an IP country that is known and not on World's restricted list
  (`WORLD_RESTRICTED` plus `SANCTIONED`);
- an attested country of residence that is not on it;
- the venue live.

It runs on `/quote` (through `worldCover`), on `/order` and on `/submit`. The
legacy `/api/markets/execute` and `/api/markets/submit` gate too. A restricted
request gets the odds with no buy button and no world.xyz link.

**Up/Down rounds** (`lib/world/updown.ts`):

- **Rounds.** Series `WX{ASSET}{5|15|60}M` for SOL, BTC, ETH, HYPE and XRP.
  Up buys YES and Down buys NO. Up wins when the close is at or above the
  open.
- **Settlement.** Rounds settle on the Chainlink Data Streams 60-second
  average, not a single tick. Each card and ticket shows the settlement line
  (`settlementLine`).
- **Last call.** The server stops quoting a round 20 s before it closes
  (`ROUND_LAST_CALL_MS`).
- **Live check.** `GET https://bracemarkets.com/api/world/rounds?asset=SOL`
  returned live SOL rounds, each with
  `settlement.url = https://data.chain.link/streams/sol-usd-twap-60s-streams`
  (Dec 8, 2026, 13:59 UTC).

### World without a key

- **No call.** `need()` in `lib/world/client.ts` throws `unavailable` (503)
  without making a network call. `lib/world/world.test.ts` checks it.
- **Status.** `GET /api/world/status` answers `configured: false`.
- **What renders.** The rounds cards and the landing's World section are not
  rendered. Hedge, Floor and positions say World quotes are off on this
  deployment and link to the market on world.xyz. The crowd strip shows no
  World line.
- **On the live site.** `/api/world/status` answered `configured: true`,
  `state: "live"` (Dec 8, 2026, 13:59 UTC).

**Tested.**

- Unit tests: `lib/world/world.test.ts` (config, parse, client, hedge maths,
  cover, region, landing, confirm), `lib/world/updown.test.ts`,
  `lib/world/ticker.test.ts`, `lib/world/browser.test.ts`,
  `app/api/world/submit/route.test.ts` and `lib/markets/geo.test.ts`.
- e2e: `e2e/world.spec.ts` skips its live checks unless `/api/world/status`
  says configured. `e2e/hedge.spec.ts` and `e2e/neutralize-drawer.spec.ts`
  stub the keyless quote. `e2e/smoke.spec.ts` expects `#world` only when
  configured.
- Local runs: `pnpm world:mock` serves World's recorded shapes for
  development without a key.
- **Not tested on chain**: World has no devnet, and the test environment has
  no World key ([ONCHAIN-PROOF.md](ONCHAIN-PROOF.md#not-tested-and-why)).

## Neutralize: one ticket, two venues

```mermaid
flowchart LR
  POS["Phoenix position<br/>+ next release"] --> ODDS["lib/odds<br/>liq odds before and after"]
  ODDS --> PICK{Play}
  PICK -->|Timeout| TO["Reduce-only cut, then restore<br/>Phoenix orders, signed each time"]
  PICK -->|Shield| SH["Cross → isolated margin, then back<br/>Phoenix transfers"]
  PICK -->|Hedge| HE{"World lists<br/>the release?"}
  PICK -->|Floor| FL{"World round for<br/>the asset?"}
  HE -->|Fed| WH["World Fed bracket<br/>/api/world/*"]
  FL -->|SOL BTC ETH XRP HYPE| WF["World hourly round<br/>/api/world/*"]
  HE -->|no| MK["Fallback quote<br/>/api/markets/*"]
  FL -->|no| MK
  TO & SH --> TB["/api/trade/build → sign → /api/trade/send"]
```

| Play | Venue | Legs | Code |
|---|---|---|---|
| **Timeout** | Phoenix | A reduce-only market order before the release, then a restore at the window's end, capped at what the cut filled (`boundRestore`) | `timeoutTicket` in `lib/trade/plays.ts`, `lib/trade/plans.ts` |
| **Shield** | Phoenix | Move cross margin into the isolated position, then back. Isolated positions only | `shieldTicket` |
| **Hedge** | World when the release is a Fed decision (`worldEventFor`) | One World buy | `hedgeTicket`, `NeutralizeTicket.tsx` |
| **Floor** | World when the asset has hourly rounds (`updownAsset`) | One World buy | `floorTicket` |

Fallbacks:

- **Hedge** falls back when World lists no market for the release. Only Fed
  decisions map to World (`worldEventFor`); CPI, jobs and PPI have none
  (`lib/world/events.ts`).
- **Floor** falls back when the asset has no World rounds. It depends on the
  asset (`updownAsset`), not the release, so a SOL Floor through CPI still
  buys a World round.

The fallback quotes through `lib/markets` (`useCover.ts`,
`/api/markets/quote|execute|submit`). Its only buyable venue there is World's
generic provider: Kalshi is shown only with `KALSHI_PUBLIC_DISPLAY=1`, and
DFlow is dormant (`lib/markets/dflow.ts`).

On mainnet each Timeout leg is a Phoenix order the trader signs. The ticket
says so: "the sign-once Timeout program is on devnet only, not on mainnet yet"
(`app/_components/trade/neutralize.ts`). Clock-triggered legs are kept in
`localStorage` (`brace.plans.v1`) and run in order.

**Tested.** `e2e/neutralize.spec.ts`, `e2e/neutralize-drawer.spec.ts`,
`e2e/hedge.spec.ts`, `app/_components/trade/neutralize.test.ts` and
`lib/trade/plays.test.ts`.

## Timeout: Brace's Solana program

`programs/timeout` is a Pinocchio program, id
`tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82` (`src/lib.rs`,
`lib/timeout/constants.ts`).

- **Instructions** (`src/instruction.rs`): Arm, Cut, Restore, Cancel, Close,
  Guard.
- **What the trader signs, once.** Timeout `arm`, then Phoenix
  `CreatePermission` and `SetPermission`. The permission grants the position
  authority bit (`1<<13`: trade, never withdraw). It expires at the restore
  deadline and allows 2 actions (`lib/timeout/instructions.ts`).
- **Cut and Restore** are permissionless keeper cranks. They CPI Phoenix's
  `PlaceMarketOrderDelegated`, signed by the play's delegate PDA. The cut is
  reduce-only, and fills are measured from the trader account before and
  after (`src/processor.rs`).
- **Bounds** (`src/policy.rs`):
  - the window is at most 24 h;
  - the restore grace is 60 s to 6 h;
  - the cut is at most the position, and the restore at most the cut;
  - the owner's price limits are required, and a keeper can only tighten
    them.
- **Networks** (`lib/timeout/network.ts`, `NEXT_PUBLIC_TIMEOUT_NETWORK`). On
  devnet the venue is the stub `programs/stub-venue`, because Phoenix has no
  devnet. **Not deployed on mainnet.**
- **Not wired to the UI yet.** No in-app button calls `/api/timeout/arm`. The
  keeper runs from `scripts/timeout-keeper.ts`, not from a cron.

**Tested.**

- `pnpm timeout:test`: fmt, clippy, unit and property tests, golden vectors,
  an SBF build, and fork tests (`tests/fork.rs`) that CPI into Phoenix's real
  mainnet binary in LiteSVM.
- Devnet: 19/19 checks through the app's routes, and 15/15 of the security
  review's proofs of concept against the upgraded program
  ([ONCHAIN-PROOF.md](ONCHAIN-PROOF.md#devnet-run-timeout-and-receipts),
  [SECURITY.md](SECURITY.md)).

## Odds data: World first, then Jupiter, Polymarket, Hyperliquid

```mermaid
flowchart TD
  W["World<br/>venue: tradable"] --> M{"Same question?<br/>same title, or same topic<br/>resolving within 3 days"}
  J["Jupiter Prediction Markets<br/>odds data"] --> M
  P["Polymarket<br/>odds data"] --> M
  H["Hyperliquid outcomes<br/>odds data"] --> M
  M -->|yes, in the crowd strip| KEEP["World's line is shown,<br/>the other line is dropped"]
  M -->|no, or on event pages| BOTH["World first,<br/>then odds data, labelled"]
```

### What each source contributes

| Source | What Brace reads | What it adds | Code |
|---|---|---|---|
| **World** | Live events, books, rounds, price ticks | The tradable market. Its odds lead wherever it lists the question | `lib/world` |
| **Jupiter Prediction Markets** | `api.jup.ag/prediction/v1` `/events/search`, `/events/{id}?includeMarkets=true` | The first odds-data source for releases World does not list (CPI, jobs, PPI; `lib/world/events.ts`). It carries Polymarket's books on Solana | `lib/crowd/jupiter.ts` |
| **Polymarket** | Gamma `/events`, `/markets`; CLOB `/prices-history` | Odds when Jupiter has no answer; price ladders ("SOL touches $K by date") for the crowd's liq odds; the hourly price history behind event-page odds charts | `lib/crowd/polymarket.ts`, `crowdHistory` in `app/_lib/crowd.ts` |
| **Hyperliquid** (HIP-4 outcome markets) | `POST api.hyperliquid.xyz/info`: `outcomeMeta`, `allMids` | Another read on the same questions, such as the Fed decision, and BTC price ladders | `lib/crowd/hyperliquid.ts` |
| **Jupiter Prediction positions** | `GET /prediction/v1/positions?ownerPubkey=` | A wallet's prediction bets on My risk, next to the perps they hedge or double | `lib/venues/prediction.ts`, `GET /api/v1/predictions/{address}` |
| **Jupiter Perps positions** (and Pacifica, BULK, Bullet) | Each venue's public positions API | The wallet's perps elsewhere, priced by the same engine from that venue's own liquidation price | `lib/venues/index.ts` |

### What the data is used for, and what it is not

- **Odds next to the model, not inside it.** The liq-odds engine (`lib/odds`)
  takes no crowd input. `crowdLadders` in `app/_lib/crowd.ts` reads price
  ladders for SOL, BTC and ETH, and `lib/crowd/implied.ts` fits one implied
  touch volatility to them. That gives the crowd's liq odds at the same price
  and hold, which `/api/v1/odds` returns as `crowd`, with `disagreement` when
  model and crowd differ by more than 2×. The crowd number is hidden when the
  ladder traded under $10k, or when no strike lies within 2× of the
  liquidation distance.
- **Scenario outcomes.** The Fed scenario ladder in `app/_lib/events.ts` uses
  Polymarket's odds recorded on Dec 3, 2026 (`source: "polymarket"`), a fixed
  snapshot, not a live read. Every other release uses the model's own ladder:
  the asset's jump size in sigmas (`SIGMA_LADDER`), or a hot / in line / cold
  split marked `source: "model"`.
- **Hedges are sized and priced without the odds data.**
  - The payout is the Phoenix position's margin at risk through the release,
    from the model's stress move (`worstCaseWithout` in `lib/trade/plays.ts`).
  - The contracts and the price are World's own book (`worldCover` in
    `lib/world/cover.ts`, `sizeCover` in `lib/world/hedge.ts`).
  - The odds data never sets a price Brace executes at.

### How World is prioritised

- **The crowd strip.** `mergeTicker` in `lib/world/ticker.ts` shows up to 22
  World lines, then the odds data. Another source's line is dropped when it
  asks the same question as a World line: the same normalised title, or the
  same topic resolving within three days. World's figure wins "because World
  is where Brace trades it".
- **`/predictions`.** The SOL rounds card comes first. Then the **World
  markets** board: World's live markets in tabs by World's own categories,
  each card with a "Trade on World" button (`lib/world/board.ts`,
  `app/_lib/worldboard.ts`, `WorldBoard.tsx`).
  - Where Jupiter or Polymarket price the same question, a card adds a small
    "Also priced on" line. That happens only when both resolve within three
    days of each other, which means the same meeting (`SAME_QUESTION_MS`,
    `boardCardFor`).
  - The lead question shows World's outcomes first, when World lists it.
  - The odds data follows under "Also priced on other venues", tagged "Odds
    data · read only" (`app/predictions/page.tsx`).
- **Event pages.** World's market on the event renders first, then its live
  rounds, then the odds data. The odds data is tagged "Odds data", with the
  tooltip "Read for odds only. Brace trades on World and Phoenix."
  (`app/e/[event]/page.tsx`).
- **Landing event cards.** Where World lists an event's question (the Fed),
  the card reads "On World", with World's prices and "Trade on World"; the
  odds-data figure becomes an "also priced on" line (`worldFor()` in
  `app/_lib/home.ts`). The landing's hero logo row names only where users
  trade and sign in.
- **Brace AI.** The system prompt has it lead with World's figure where World
  prices a question, then give other venues as "also priced on", with their
  source (`lib/ai/prompt.ts`).
- **Order among the data sources** (`lib/crowd/config.ts`, `service.ts`):
  - The default order is Jupiter, Polymarket, Hyperliquid. Kalshi is read
    only when `KALSHI_PUBLIC_DISPLAY=1`, and `CROWD_SOURCES` overrides the
    order.
  - `"best"` takes the first source that answers.
  - `"all"` drops Polymarket's copy when Jupiter answers, because Jupiter
    re-serves Polymarket's books (tested in `lib/crowd/jupiter.test.ts`).

### When a source is down

| Down | What happens |
|---|---|
| World | The strip shows one line, "World markets · Source unavailable", and every other source still shows. World's 2.5 s budget keeps the page from waiting (`app/_lib/home.ts`). Tickets keep their last quote, which goes stale after 15 s, and the buy is disabled until a fresh one lands |
| Jupiter | `"best"` falls through to Polymarket, then Hyperliquid. In `"all"`, Polymarket's own copy is no longer dropped |
| Any odds source | Returns nothing for that read and never fails the page (`lib/crowd/service.ts`). A cached copy is served past its freshness for up to 10× the TTL, flagged `stale`. The TTL is `CROWD_TTL_SECONDS`, default 60 s |
| Every ladder source | `crowdLadders` returns `[]`, and the crowd's liq odds are left out rather than guessed |
| Jupiter positions | `GET /api/v1/predictions/{address}` answers 502 `upstream`, or 503 `geo_blocked`: Jupiter refuses US and South Korean IPs, so this route runs in `fra1` (`vercel.json`) |

**Tested.** `lib/crowd/crowd.test.ts` (including "KALSHI_PUBLIC_DISPLAY=0
never calls Kalshi"), `lib/crowd/jupiter.test.ts`, `lib/world/ticker.test.ts`
(dedupe against World listings recorded Dec 8, 2026), `lib/world/board.test.ts`
(category order, the Fed card leading with its catalog link, same-meeting
pairing) and `e2e/predictions.spec.ts` (the World board above the other
venues with a key; without one, the board says why and shows no number).

## Environment

Names only. Values never leave the server, except the three `NEXT_PUBLIC_`
variables, which are public by design.

| Integration | Variables |
|---|---|
| Wallets | `NEXT_PUBLIC_PRIVY_APP_ID`, `NEXT_PUBLIC_PRIVY_CLIENT_ID` |
| Phoenix and Solana | `SOLANA_RPC_URL`, `PHOENIX_API_URL`, `BRACE_DEFAULT_SLIPPAGE_BPS`, `BRACE_MAX_SLIPPAGE_BPS`, `BRACE_PRIORITY_FEE_MICROLAMPORTS`, `BRACE_MAX_PRIORITY_FEE_MICROLAMPORTS` |
| Builder fees | `BRACE_BUILDER_AUTHORITY`, `BRACE_BUILDER_FEE_BPS`, `BRACE_BUILDER_PDA_INDEX`, `BRACE_BUILDER_SUBACCOUNT_INDEX` |
| World | `WORLD_API_KEY`, `WORLD_API_URL`, `WORLD_QUOTE_URL`, `WORLD_LANDER_URL`, `WORLD_WS_URL`, `WORLD_FEE_ACCOUNT`, `WORLD_FEE_SCALE`, `BRACE_WORLD`, `BRACE_ATTEST_SECRET` |
| Region | `BRACE_DEV_COUNTRY` (outside production only) |
| Odds data | `CROWD_SOURCES`, `CROWD_TTL_SECONDS`, `JUPITER_API_KEY`, `KALSHI_PUBLIC_DISPLAY`, `BRACE_KALSHI` |
| Timeout | `NEXT_PUBLIC_TIMEOUT_NETWORK`; keeper scripts only: `KEEPER_KEYPAIR`, `TIMEOUT_ATTESTER_KEYPAIR`, `TIMEOUT_ATTEST_POLICY` |
| Memos | `BRACE_COMMIT_SECRET_KEY`, `BRACE_COMMIT_CLUSTER` |

## Known gaps

These are true of `main` as of this page's date:

- **World on chain.** No World buy has been tested on chain. Its signing
  checks are covered offline, and its pages by e2e.
- **Phoenix on chain.** Phoenix transactions are simulated on mainnet, never
  sent, by these tests.
- **Timeout.** It runs on devnet only. It has no UI button and no scheduled
  keeper.
- **The fallback cover path.** `/api/markets/submit` (Hedge with no World
  event mapping, Floor on an asset without rounds) re-checks the region gate. It does not bind the
  signed bytes to an issued order the way `/api/world/submit` does.
- **Email sign-in in CI.** CI has no Privy app id or inbox, so email sign-in
  and the embedded wallet are checked by hand on devnet
  ([WALLETS.md](WALLETS.md#verified-on-devnet-dec-8-2026)), not by CI.
