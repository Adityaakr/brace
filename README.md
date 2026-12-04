# Brace

**Live:** https://brace-beta.vercel.app · demo book: https://brace-beta.vercel.app/w/demo · API: https://brace-beta.vercel.app/api/v1/events ([docs](docs/API.md))

Game day for your whole book. Brace is an event risk screen for leveraged perp traders on Solana: every scheduled event that can move your positions (jobs report, Fed, CPI), the **modeled liq odds** that it liquidates each Phoenix position, and the same window on a quiet day for comparison.

- Paste any Solana wallet (no login) → `/w/<address>`. Connect a wallet only to act.
- Positions, collateral and margin mode come from Phoenix's public API.
- Liq odds = probability that price **touches** the liquidation level in a 90-minute window around the release, from a diffusion + release-jump model whose inputs are shown next to every number.

Product brief: [docs/brief.md](docs/brief.md). Design system and its reasons: [docs/DESIGN.md](docs/DESIGN.md), with screens of every page in [docs/screens/](docs/screens/). How the product is structured (five sections, the Today command center) and why: [docs/PRODUCT-IA.md](docs/PRODUCT-IA.md).

## Pages

| Route | What it is |
|---|---|
| `/` | Landing: the next print with its countdown, the demo book's odds, and every Phoenix market, all live |
| `/today` | The command center: your saved book (or the demo book) against the next releases, one tap to Neutralize, the next print, event cards, Phoenix movers |
| `/events`, `/e/[id]` | Every release in the next 60 days (macro and earnings), and one event with the crowd's odds |
| `/markets`, `/markets/[symbol]` | All Phoenix perps with OI, funding, safe leverage and the next release; a market's hourly chart with releases and liq lines marked; `?c=earnings` for upcoming earnings |
| `/markets/predictions` | The Kalshi board: rates path, inflation, jobs, crypto, game day |
| `/risk`, `/w/[address]` | Paste a wallet (or open the demo book); liq odds per position through each release. `/w/demo?tour=1` starts the guided tour |
| `/w/[address]/n/[pos]` | The Neutralize ticket: Timeout, Shield, Hedge, Floor |
| `/board` | Markets › Liquidation board: how much Phoenix OI sits one print from liquidation (pre-print snapshot) |
| `/receipts`, `/r/[id]` | What was quoted before each release and what happened |
| `/calibration` | Accuracy: the live tally, and the 2026 backtest until it has data |
| `/alerts` | Opt in to a heads-up before the print |

## Quick start

```bash
pnpm install
pnpm dev            # http://localhost:3000
```

No keys are needed to run it locally. With no `.env` at all, every page renders from live public data:
- Phoenix markets, trader state and candles;
- the BLS, Fed and BEA calendars;
- Kalshi's public odds.

The demo book (`/w/demo`) and any pasted Phoenix wallet work read-only.

Keys only turn on the write and outbound paths:
- Blob storage for receipts and the board;
- push, email and Telegram alerts;
- the Timeout keeper.

Without a key, each of those shows its empty or "pending" state instead of failing.

The site follows the Nebulink Framer template: tokens, type, components and section map are in [docs/DESIGN-FRAMER.md](docs/DESIGN-FRAMER.md). Screens of every page are in [docs/screens/](docs/screens/), named `<page>-<desktop|phone>.jpg`.

| Command | What it does |
|---|---|
| `pnpm check` | typecheck + lint + unit tests (the pre-push gate) |
| `pnpm test` | vitest unit tests |
| `pnpm bench` | vitest benchmarks (odds engine, parsers, receipts loop, markets, alert fan-out, ticket repricing) |
| `pnpm receipts quote <event-id>` | quote the live Phoenix book for an event; `snapshot`, `settle`, `tick`, `calibration` run the loop ([docs/RECEIPTS.md](docs/RECEIPTS.md)) |
| `pnpm build && pnpm e2e` | production build + Playwright smoke (desktop + mobile) |
| `node scripts/screens.mjs http://localhost:3000` | desktop and phone screenshots of every product route into `docs/screens/` (`BOOK=<address>` for the personalised views) |
| `node scripts/measure-ui.mjs http://localhost:3000` | route budget against `pnpm start`: HTML, JS, CSS and font bytes, and LCP on a throttled phone ([docs/PERF.md](docs/PERF.md)) |

## Layout

| Path | Owns |
|---|---|
| `lib/types.ts` | Shared domain types (Position, Market, Tier, EventDef, LiqOdds, Receipt) |
| `lib/phoenix/` | Typed Phoenix REST client: trader state, markets, tiers, mark prices |
| `lib/odds/` | Liq distance (isolated + cross) and the touch-probability engine |
| `lib/events/` | The slate: scheduled releases, time zones, countdowns |
| `lib/markets/` | Prediction-market odds (Kalshi live, World behind a key), Hedge/Floor quote engine, geo gate ([docs/MARKETS.md](docs/MARKETS.md)) |
| `lib/alerts/` | Opt-in pre-event alerts by web push, email and Telegram ([docs/MARKETS.md](docs/MARKETS.md#alerts)) |
| `lib/receipts/` | Calibration loop: whole-exchange snapshot before each release, realized path and receipt after, the tally ([docs/RECEIPTS.md](docs/RECEIPTS.md)) |
| `lib/trade/`, `lib/wallet/` | Neutralize plays (Timeout, Shield, Hedge, Floor), simulate-first Phoenix transactions, Wallet Standard connect ([docs/TRADE.md](docs/TRADE.md)) |
| `app/` | Next.js App Router routes; shared shell: header in `app/_components/SiteHeader.tsx`, sidebar and phone tab bar in `app/_components/shell/`, tokens and components in `app/globals.css` |
| `app/api/v1/` | Public read-only JSON API for embeds ([docs/API.md](docs/API.md)) |
| `docs/` | Brief, Phoenix API notes ([PHOENIX.md](docs/PHOENIX.md)), performance log ([PERF.md](docs/PERF.md)) |
