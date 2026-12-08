<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/brand/logo-dark.png">
  <img alt="Brace Markets" src="public/brand/logo-light.png" height="40">
</picture>

# Brace Markets

**Live:** https://brace-beta.vercel.app · API: https://brace-beta.vercel.app/api/v1/events ([docs](docs/API.md))

Brace Markets trades on two venues, both on Solana: **[Phoenix](https://phoenix.trade) perps** (crypto, stocks, FX and commodities) and **[World](https://world.xyz) prediction markets**, with every scheduled event priced in. It covers every event that can move a position: jobs, Fed, CPI, earnings, unlocks, sports. For each event it shows the **modeled liq odds** that it liquidates each position, a quiet-day comparison, and the crowd's odds.

- **World, the prediction-market venue.** Live Up/Down rounds for SOL, BTC, ETH, HYPE and XRP (every 5 minutes, 15 minutes and hour) on the trade page, landing and Predictions, with prices relayed live from World's websocket, and the Fed decision market on the Fed page. Up, Down, Hedge and Floor are bought in the trader's own wallet and landed through World's Lander. Rounds settle on the Chainlink 60-second average. The API key stays on the server, and World's restricted regions are blocked server-side. [docs/WORLD.md](docs/WORLD.md)
- **Odds data, not venues.** The crowd's odds come from Jupiter Prediction Markets first (Polymarket's books on Solana), then Polymarket and Hyperliquid (Kalshi with `KALSHI_PUBLIC_DISPLAY`). They are labelled "Odds data" wherever they appear; nothing is bought on them. [docs/DATA.md](docs/DATA.md)

- Sign in with email, Google or X (Privy creates a Solana wallet) or connect Phantom, Solflare or Backpack. You sign every transaction; Brace never holds a key.
- Any wallet can be viewed read-only at `/w/<address>`.
- Positions, collateral and margin mode come from Phoenix's public API.
- Liq odds = probability that price **touches** the liquidation level in a 90-minute window around the release, from a diffusion + release-jump model whose inputs are shown next to every number.

Product brief: [docs/brief.md](docs/brief.md). Design system and its reasons: [docs/DESIGN.md](docs/DESIGN.md); the name, the mark and every icon: [docs/BRAND.md](docs/BRAND.md), with screens of every page in [docs/screens/](docs/screens/). How the product is structured (five sections: Trade, Markets, Events, Portfolio, Proof) and why: [docs/PRODUCT-IA.md](docs/PRODUCT-IA.md). Brace AI, the in-app assistant (off unless `BRACE_AI_ENABLED`): [docs/AI.md](docs/AI.md).

## Pages

| Route | What it is |
|---|---|
| `/` | Landing: what Brace is, on live data. Next release and a live dashboard, live marks ticker, World's live SOL rounds, sourced liquidation stats with live odds, top markets, the week ahead, how it works, an interactive leverage vs liq-odds explainer, self-custody, data sources, proof, roadmap, FAQ |
| `/app` | App home: the next high-impact event with the crowd's odds and how it moves Phoenix markets, breaking moves, the markets most at risk into the next print, markets to watch, the week ahead |
| `/events`, `/e/[id]` | The fixture list: the next two weeks as a heat calendar you can pick a day from, the next high-impact event opened up, and every event (macro, rates, earnings, crypto, commodities, politics, sports) with its crowd and forecast, the markets it moves and their liq odds at 5x, 10x, 20x or max; a row opens into its analysis (past releases, open interest riding in, one line on what it means). One event with crowd odds and their day's move, how BTC, ETH and SOL moved after past releases, its impact on every market at 5x–max, the board and your positions |
| `/markets`, `/markets/[symbol]` | Every Phoenix perp: sortable table with sparklines, watchlist, asset-class tabs and event risk; a market's chart with releases and liq lines marked |
| `/trade/[market]` | The trade terminal: live chart with releases on the axis, book and tape, order ticket with liq odds through the next release, positions and orders, funds; for SOL, BTC, ETH, HYPE and XRP, World's live Up/Down rounds under the chart, buyable in the wallet |
| `/predictions` | World first (the SOL rounds and the Fed market), then the crowd's odds on every event that moves a Phoenix perp, labelled as odds data |
| `/portfolio` | Your Phoenix account, live: equity, PnL chart (24h/7d/30d), positions with next-event odds, open orders, event risk, balances, trade/funding/order history, transfers; deposit, withdraw and transfer |
| `/w/[address]` | The same portfolio for any wallet, read-only |
| `/w/[address]/n/[pos]` | The Neutralize ticket: Timeout, Shield, Hedge, Floor |
| `/board` | Liquidation board: where leverage breaks into the next release, and the pre-print snapshot of Phoenix OI at risk |
| `/markets/predictions` | Prediction odds board (only with `KALSHI_PUBLIC_DISPLAY` on) |
| `/receipts`, `/r/[id]` | What was quoted before each release and what happened |
| `/calibration` | Accuracy: the live tally, and the 2026 backtest until it has data |
| `/alerts` | A heads-up before a release moves your positions |
| `/terms` | Terms and privacy (`#privacy`) |

## Quick start

```bash
pnpm install
pnpm dev            # http://localhost:3000
```

No keys are needed to run it locally. With no `.env` at all, every page renders from live public data:
- Phoenix markets, trader state and candles;
- the BLS, Fed and BEA calendars;
- Jupiter, Polymarket and Hyperliquid odds data (Kalshi with `KALSHI_PUBLIC_DISPLAY`).

`WORLD_API_KEY` (server only, in `.env.local`; never a `NEXT_PUBLIC_` variable) turns on World: the rounds cards, live prices and buying. Without it the World cards are not rendered.

Any Phoenix wallet can be viewed read-only. Sign-in needs `NEXT_PUBLIC_PRIVY_APP_ID` (see below); without it, the header falls back to a Wallet Standard connect.

Keys only turn on the write and outbound paths:
- Blob storage for receipts and the board;
- push, email and Telegram alerts;
- the Timeout keeper.

Without a key, each of those shows its empty or "pending" state instead of failing.

## Sign-in (Privy)

Sign-in and wallets run on [Privy](https://www.privy.io): email, Google or X, an embedded Solana wallet created for users who don't have one, and Phantom, Solflare or Backpack as sign-in or linked wallets. The SDK loads only when someone presses **Sign in** or already has a session, so read-only pages never download it. Brace never holds keys and never needs the Privy app secret: every transaction is approved by the user in Privy's confirmation screen or their own wallet.

To turn it on:
1. Create an app at [dashboard.privy.io](https://dashboard.privy.io) (one per environment if you like).
2. **Login methods:** enable Email, Google, Twitter (X) and External wallets.
3. **Wallets › Embedded wallets:** enable **Solana**, creation **on login for users without wallets**. Leave Ethereum off.
4. **Wallets › External wallets:** enable Solana wallets (Phantom, Solflare, Backpack).
5. **Settings › Allowed origins (domains):** `http://localhost:3000` and `https://brace-beta.vercel.app` (plus any preview domain you use).
6. Copy the **App ID** into `NEXT_PUBLIC_PRIVY_APP_ID` (`.env.local` locally; Vercel › Project › Environment Variables for deploys) and redeploy.

Without `NEXT_PUBLIC_PRIVY_APP_ID` the header's account button connects a browser wallet directly (Wallet Standard), so local development can still sign.

The site follows the Nebulink Framer template: tokens, type, components and section map are in [docs/DESIGN-FRAMER.md](docs/DESIGN-FRAMER.md). Screens of every page are in [docs/screens/](docs/screens/), named `<page>-<desktop|phone>.jpg`.

| Command | What it does |
|---|---|
| `pnpm check` | typecheck + lint + unit tests (the pre-push gate) |
| `pnpm test` | vitest unit tests |
| `pnpm bench` | vitest benchmarks (odds engine, parsers, receipts loop, markets, alert fan-out, ticket repricing, World price relay, Jupiter parse) |
| `pnpm receipts quote <event-id>` | quote the live Phoenix book for an event; `snapshot`, `settle`, `tick`, `calibration` run the loop ([docs/RECEIPTS.md](docs/RECEIPTS.md)) |
| `pnpm backtest` | replay the liq-odds engine on every CPI, jobs and Fed release since Dec 2024 and score it; `--windows` re-quotes the committed window paths with the current model, offline ([docs/BACKTEST.md](docs/BACKTEST.md)) |
| `pnpm build && pnpm e2e` | production build + Playwright smoke (desktop + mobile) |
| `pnpm brand` | regenerate the favicons, app icons, badge, bare marks and lockups from `app/_lib/brand.ts` ([docs/BRAND.md](docs/BRAND.md)) |
| `node scripts/screens.mjs http://localhost:3000` | desktop and phone screenshots of every product route into `docs/screens/` (`BOOK=<address>` for the personalised views) |
| `node scripts/measure-ui.mjs http://localhost:3000` | route budget against `pnpm start`: HTML, JS, CSS and font bytes, and LCP on a throttled phone ([docs/PERF.md](docs/PERF.md)) |
| `node scripts/measure-10x.mjs <base> [route ...]` | TTFB, LCP, CLS (with the elements that shifted), load and bytes on a desktop and a throttled phone, live or local ([docs/PERF.md](docs/PERF.md)) |
| `node scripts/audit-10x.mjs <base> <outDir> [route ...]` | each route at 1440, 1024 and 390: first-fold screens, horizontal overflow and layout shift over 5 s after load |

## Layout

| Path | Owns |
|---|---|
| `lib/types.ts` | Shared domain types (Position, Market, Tier, EventDef, LiqOdds, Receipt) |
| `lib/phoenix/` | Typed Phoenix REST client: trader state, markets, tiers, mark prices |
| `lib/odds/` | Liq distance (isolated + cross) and the touch-probability engine |
| `lib/backtest/` | Past release times, window replay and cluster-bootstrap scoring behind `pnpm backtest`, and a typed reader for its output ([docs/BACKTEST.md](docs/BACKTEST.md)) |
| `lib/events/` | The slate: scheduled releases, time zones, countdowns |
| `lib/world/` | World, the prediction-market venue: typed client, Up/Down rounds, the price relay (one websocket, SSE fan-out), Hedge/Floor/Up/Down quotes, order tokens and Lander submit ([docs/WORLD.md](docs/WORLD.md)) |
| `lib/crowd/` | The crowd's odds as data: Jupiter Prediction Markets, Polymarket, Hyperliquid, Kalshi ([docs/DATA.md](docs/DATA.md)) |
| `lib/markets/` | Venue-agnostic odds engine (Kalshi ticket), geo gate ([docs/MARKETS.md](docs/MARKETS.md)) |
| `lib/alerts/` | Opt-in pre-event alerts by web push, email and Telegram ([docs/MARKETS.md](docs/MARKETS.md#alerts)) |
| `lib/receipts/` | Calibration loop: whole-exchange snapshot before each release, realized path and receipt after, the tally ([docs/RECEIPTS.md](docs/RECEIPTS.md)) |
| `lib/trade/`, `lib/wallet/` | Neutralize plays (Timeout, Shield, Hedge, Floor), simulate-first Phoenix transactions, Wallet Standard connect ([docs/TRADE.md](docs/TRADE.md)) |
| `app/` | Next.js App Router routes; shared shell: header in `app/_components/SiteHeader.tsx`, sidebar and phone tab bar in `app/_components/shell/`, tokens and components in `app/globals.css` |
| `app/api/v1/` | Public read-only JSON API for embeds ([docs/API.md](docs/API.md)) |
| `lib/ai/`, `app/api/ai/chat/` | Brace AI: read-only tools over Brace's live data, the Claude tool loop, limits and the streaming route ([docs/AI.md](docs/AI.md)) |
| `docs/` | Brief, Phoenix API notes ([PHOENIX.md](docs/PHOENIX.md)), performance log ([PERF.md](docs/PERF.md)) |
