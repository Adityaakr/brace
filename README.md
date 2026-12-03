# Brace

**Live:** https://brace-beta.vercel.app · demo book: https://brace-beta.vercel.app/w/demo · API: https://brace-beta.vercel.app/api/v1/events ([docs](docs/API.md))

Game day for your whole book. Brace is an event risk screen for leveraged perp traders on Solana: every scheduled event that can move your positions (jobs report, Fed, CPI), the **modeled liq odds** that it liquidates each Phoenix position, and the same window on a quiet day for comparison.

- Paste any Solana wallet (no login) → `/w/<address>`. Connect a wallet only to act.
- Positions, collateral and margin mode come from Phoenix's public API.
- Liq odds = probability that price **touches** the liquidation level in a 90-minute window around the release, from a diffusion + release-jump model whose inputs are shown next to every number.

Product brief: [docs/brief.md](docs/brief.md).

## Quick start

```bash
pnpm install
pnpm dev            # http://localhost:3000
```

| Command | What it does |
|---|---|
| `pnpm check` | typecheck + lint + unit tests (the pre-push gate) |
| `pnpm test` | vitest unit tests |
| `pnpm bench` | vitest benchmarks (odds engine, parsers, receipts loop, markets, alert fan-out, ticket repricing) |
| `pnpm receipts quote <event-id>` | quote the live Phoenix book for an event; `snapshot`, `settle`, `tick`, `calibration` run the loop ([docs/RECEIPTS.md](docs/RECEIPTS.md)) |
| `pnpm build && pnpm e2e` | production build + Playwright smoke (desktop + mobile) |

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
| `app/` | Next.js App Router routes |
| `app/api/v1/` | Public read-only JSON API for embeds ([docs/API.md](docs/API.md)) |
| `docs/` | Brief, Phoenix API notes ([PHOENIX.md](docs/PHOENIX.md)), performance log ([PERF.md](docs/PERF.md)) |
