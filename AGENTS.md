# AGENTS.md

Guidance for AI coding agents working in this repository. People should start
with the [README](README.md). To understand the product without running it,
read [`llms.txt`](llms.txt). To check its claims, read
[`docs/judge.json`](docs/judge.json).

## What this is

Brace Markets shows leveraged traders on Solana the modeled odds that each
Phoenix perp position is liquidated through the next scheduled release (Fed,
CPI, jobs, earnings), next to the crowd's odds, and lets them cut, shield or
hedge that risk in one ticket. Brace trades on two venues, **Phoenix** (perps)
and **World** (prediction markets). It reads **Jupiter Prediction Markets,
Polymarket and Hyperliquid** as odds data only.

## Commands

| Command | Use it for |
|---|---|
| `pnpm install` | Install (pnpm 10, Node 20 or later) |
| `pnpm check` | typecheck + zero-warning lint + unit tests |
| `pnpm verify` | `pnpm check`, a production build, then the full Playwright suite (desktop and mobile) on a server it starts (`PORT`, default 3100; a server already on that port is reused). Run it before every push to `main`: GitHub CI runs only by hand (`workflow_dispatch`) since Dec 8 2026 |
| `pnpm test` | vitest: `lib/**/*.test.ts` and `app/**/*.test.ts` |
| `pnpm build && pnpm start -p <port>` | A production server. Use it for screenshots, measurements and e2e: `next dev` is very slow on this app, and on `127.0.0.1` it does not hydrate |
| `E2E_BASE_URL=http://localhost:<port> pnpm e2e` | Playwright, desktop and mobile, against that server |
| `pnpm timeout:test` | The Solana program: fmt, clippy, unit and property tests, SBF build, and fork tests on Phoenix's mainnet binary (needs network) |
| `pnpm llms` | Rebuild `llms-full.txt` and copy the agent files into `public/` |
| `pnpm backtest --windows` | Re-score the model on the committed backtest data, offline |

No keys are needed: with no `.env`, every page renders from live public data.
[`.env.example`](.env.example) lists what each key turns on.

## Where things are

| Path | What |
|---|---|
| `lib/odds/` | The liq-odds engine. Every surface (pages, API, Blink, Brace AI, receipts) calls it; do not compute odds anywhere else |
| `config/models.ts` | Model assumptions and `MODEL_VERSION` |
| `lib/phoenix/`, `lib/world/` | The two venue clients |
| `lib/crowd/`, `lib/calendar/` | Odds data and the release calendar |
| `lib/trade/`, `lib/wallet/` | Neutralize plays and simulate-first transactions |
| `lib/receipts/` | Venue scan (Phoenix's on-chain Global Trader Index), snapshots, memo commitments, receipts |
| `programs/timeout/` | The Timeout program (Rust, Pinocchio, SBPF v3) |
| `app/api/v1/` | The public read-only API. Keep `docs/openapi.json` and `docs/API.md` in step with it |
| `lib/agent/` | The agent surface: what `llms-full.txt` holds, which files `public/` serves, and the docs `pnpm build` writes to `public/` so the site serves them at their repo paths (`/docs/MODEL.md`) |
| `e2e/` | Playwright suites |

The full map is in the README, [Repository map](README.md#repository-map).

## Integrations

Brace is built on **Phoenix** (perps) and **World** (world.xyz: event markets,
Up/Down rounds, Hedge and Floor). Traders sign with a **Privy** email account
(an embedded Solana wallet) or a Wallet Standard wallet such as **Phantom** or
**Solflare**, connected directly. Jupiter Prediction Markets, Polymarket,
Hyperliquid and Jupiter Perps positions are read for data only. Every file,
flow, failure path and proof is in
[docs/INTEGRATIONS.md](docs/INTEGRATIONS.md).

| Integration | Lives in | Keep true |
|---|---|---|
| Phoenix reads | `lib/phoenix`, `lib/terminal`, `lib/receipts/discovery.ts` | Server reads go through `fetchJson` (`lib/receipts/io.ts`), which shares Phoenix's token bucket; only the order-book and mark-price reads in `lib/trade/server/phoenix.ts` use their own fetch. A failed read shows a dated stale copy or an empty state, never invented data |
| Phoenix writes | `lib/trade/server/{actions,build,send}.ts`, `app/api/trade/*` | Build with the Rise SDK and simulate the exact bytes. `signAndRelay` refuses a failed simulation. `/api/trade/send` relays only programs in `ALLOWED_PROGRAMS`, only the instructions its build token covers (`lib/trade/server/guard.ts`; a wallet may add a priority fee, Lighthouse guards or a memo), and only after verifying every signature |
| World | `lib/world`, `app/api/world/*`, `app/_components/world` | `WORLD_API_KEY` stays in server code (`lib/world/{config,client,stream}.ts`, `lib/markets/registry.ts`, `lib/markets/world/provider.ts`). Run the region gate (`gate()` in `lib/markets/geo.ts`) on quote, order and submit. `/submit` relays only the order an `/order` token binds, plus what wallets add when they sign (a priority fee, Lighthouse guards, a memo; `inspectWorldSigned`) |
| Wallets | `lib/wallet/{signer,account,store,errors}.ts`, `lib/auth`, `app/_components/auth` | All user signing goes through `signWithBrace` (`lib/wallet/signer.ts`), and every failure maps to one `SignerError` code. Privy (email only) loads lazily and only with `NEXT_PUBLIC_PRIVY_APP_ID` set. Browser wallets connect directly through Wallet Standard. See [docs/WALLETS.md](docs/WALLETS.md) |
| Timeout | `programs/timeout`, `lib/timeout` | Devnet only. No UI button arms it yet, and the keeper runs from `scripts/timeout-keeper.ts` |
| Odds data | `lib/crowd`, `lib/venues` | Never bought, and labelled "Odds data". World's line wins when World lists the same question (`mergeTicker` in `lib/world/ticker.ts`). A source that fails returns nothing and never fails the page. The liq-odds engine takes no crowd input |

## Rules

- **Never hold a key.** Every write is a transaction built and simulated on the
  server, then signed in the user's wallet. Nothing in this repo signs for a
  user. The Timeout program acts only within the bounds the trader signed.
- **Secrets stay on the server.** `WORLD_API_KEY`, `BRACE_ATTEST_SECRET`,
  `BRACE_COMMIT_SECRET_KEY` and the others are never `NEXT_PUBLIC_` variables
  and never reach the browser or a log line. Never commit `.env*` files, other
  than `.env.example`.
- **Label what is modeled.** Liq odds are a model output. The UI says
  "Modeled", and every API answer carries its `inputs` and `modelVersion`.
  Never present a modeled number as a market price, or a backtest as live
  results.
- **Venues, not data sources.** Users trade only on Phoenix and World.
  Jupiter, Polymarket and Hyperliquid appear as "Odds data" and are never
  bought. Kalshi stays off unless `KALSHI_PUBLIC_DISPLAY=1`, because its terms
  bar public display without consent.
- **World is region-gated on the server.** Keep the gate in front of every
  World buy path.
- **CI runs without a World key.** Anything World-facing must render, and pass
  e2e, with `WORLD_API_KEY` unset. Make World assertions depend on
  `/api/world/status`.
- **Animation goes through `app/motion.css`.** Reuse its primitives instead
  of writing keyframes in a page module, animate only transform and opacity,
  and never hold back first paint.
- **Next.js 16.5 with `cacheComponents`.** Await the request time (`connection()`
  or `requestNow()`) before anything that calls `Date.now()`. Route handlers and
  pages get separate copies of a module, so in-memory singletons exist twice. The
  version-matched Next docs are in `node_modules/next/dist/docs/`.
  `agentRules: false` in `next.config.ts` keeps Next from writing its own block
  into this file.
- **Claims need evidence.** A number in the README or docs comes from a run,
  a live read or a signature, and says when. If you change one, update
  `docs/judge.json` too.
- **After editing docs**, run `pnpm llms`. `lib/agent/surface.test.ts` fails
  when `llms-full.txt` or a served copy in `public/` is out of date.

## Verifying the product

- Live: <https://bracemarkets.com>, deployed from `main`.
- A two-minute path with expected results: [README](README.md#judge-it-in-two-minutes).
- The API, with no key: `curl -s "https://bracemarkets.com/api/v1/odds?symbol=SOL&side=long&leverage=20" | jq .`
- On-chain actions and signatures: [docs/ONCHAIN.md](docs/ONCHAIN.md).
- What is still open: [docs/JUDGE-REVIEW.md](docs/JUDGE-REVIEW.md#still-open).
