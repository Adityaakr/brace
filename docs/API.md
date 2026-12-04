# Brace public API (v1)

Read-only JSON, no key, CORS open (`Access-Control-Allow-Origin: *`) so
wallets and venues can embed liq odds. Responses are CDN-cached; errors are
`{ "error": { "code", "message" } }` with a matching HTTP status.

All probabilities are fractions (0.0969 = 9.69%). Every odds object carries
its model `inputs` (annual vol, jump SD, window, method, vol source): the
numbers are **modeled**, not market prices.

## `GET /api/v1/wallet/{address}`

A Phoenix wallet's positions and liq odds through every upcoming event it is
exposed to. `address` is the owner wallet or a Phoenix trader account (it is
resolved to the owner; `resolvedFrom` says so). Events: the near-term slate
(next 21 days, at least three); `?events=all` quotes every scheduled release
(into 2028). Cache: 15 s. If Phoenix is
throttling, a copy up to 5 minutes old is returned with `"stale": true`
(`fetchedAt` is its real time) and a 5 s cache.

```json
{
  "authority": "J7cQ…NbrH", "resolvedFrom": null, "slot": 477000545,
  "hasTraderAccount": true, "totalEquity": 15584.21,
  "cross": { "equity": 15584.21, "maintenanceMargin": 4201.0, "initialMargin": 8402.0, "riskTier": "safe" },
  "positions": [{ "id": "…:0:0:SOL", "symbol": "SOL", "side": "short", "marginMode": "cross", "notional": 19750.85, "leverage": 1.27, "markPrice": 64.81, "phoenixLiquidationPrice": 103.68, "…": "…" }],
  "events": [{ "id": "jobs-2026-12-04", "kind": "jobs", "releaseAt": "2026-12-04T13:30:00.000Z", "windowStart": "…", "windowEnd": "…" }],
  "odds": [{ "eventId": "jobs-2026-12-04", "positionId": "…:0:0:SOL", "withEvent": 0.0, "quiet": 0.0, "distance": 0.5996, "liquidationPrice": 103.67, "crossMarginLabel": "Cross margin: SOL moving alone, other positions held at mark", "inputs": { "annualVol": 0.7, "jumpSd": 0.018, "windowMinutes": 90, "releaseOffsetMinutes": 30, "method": "closed-form", "volSource": "config" } }]
}
```

Errors: `400 invalid_address`, `429 rate_limited` (60/min per IP),
`502 upstream` (Phoenix timeout or error; `Retry-After: 5`).

## `GET /api/v1/odds`

Liq odds for a hypothetical isolated position: the calculator behind embeds.
Cache: 5 min.

| Param | Required | Example |
|---|---|---|
| `symbol` | yes | `SOL` (any Phoenix market) |
| `side` | yes | `long` / `short` |
| `leverage` | yes | `20` (1–200) |
| `event` | no | `fed-2026-12-09` (default: next release) |
| `price` | no | `64.8` (to report a liquidation price) |
| `notional` | no | `10000` (picks the leverage tier) |

```json
{
  "event": { "id": "jobs-2026-12-04", "title": "US jobs report (November)", "releaseAt": "2026-12-04T13:30:00.000Z" },
  "symbol": "SOL", "side": "long", "leverage": 20, "maintenanceRate": 0.02, "marketMaxLeverage": 25,
  "distance": 0.030612, "liquidationPrice": 62.816327,
  "withEvent": 0.0969331, "quiet": 0.0006990735, "multiple": 138.66,
  "shockScenario": { "withEvent": 0.126, "jump": [{ "weight": 0.85, "mean": 0, "sd": 0.018 }, { "weight": 0.15, "mean": 0, "sd": 0.045 }] },
  "safeLeverage": [{ "target": 0.01, "distance": 0.049794, "maxLeverage": 14.54 }, { "target": 0.05, "distance": 0.037098, "maxLeverage": 17.74 }],
  "inputs": { "annualVol": 0.7, "jumpSd": 0.018, "windowMinutes": 90, "releaseOffsetMinutes": 30, "method": "closed-form", "volSource": "config" }
}
```

`safeLeverage[i].maxLeverage` is the highest leverage whose liq odds through
the event stay at or below `target` (capped at the market's max).

Errors: `400 invalid_*`, `404 unknown_market | unknown_event`, `429 rate_limited` (120/min per IP).

## `GET /api/v1/markets[?symbol=SOL][&class=crypto]`

Every Phoenix market (115 today), most traded first: leverage tiers, fees,
the model's annual vol, live stats, the next scheduled release that moves it,
and Brace's liq odds for an **isolated** position at 5x, 10x, 20x and the
market's max leverage through that release, plus the highest leverage that
keeps the odds ≤ 1%. Cache: 15 s (5 s when Phoenix stats are unavailable;
rows then carry `stats: null` and `statsAvailable` is false).

```json
{
  "asOf": "2026-12-03T15:09:00.531Z", "statsAt": "2026-12-03T15:09:00.000Z", "statsAvailable": true, "count": 115,
  "markets": [{
    "symbol": "SOL", "name": "Solana", "assetClass": "crypto", "displayColor": "#9945FF", "logoUri": "https://phoenixcdn.trade/logos/SOL/….svg",
    "maxLeverage": 25, "maintenanceRate": 0.02, "takerFee": 0.00035, "makerFee": 0.00005, "isolatedOnly": false, "annualVol": 0.7,
    "stats": { "markPrice": 66.23, "oraclePrice": 66.27, "prevDayMarkPrice": 72.01, "change24h": -0.08026663,
               "openInterest": 37086.71, "openInterestUsd": 2456252.8, "volume24hUsd": 10665493.58, "volume24hBase": 160164.84,
               "fundingRateHourly": 0.0000069455, "fundingRate8h": 0.0000555639, "fundingRateAnnual": 0.0608425,
               "marketCap": 38920161508.77, "at": "2026-12-03T15:09:00.000Z" },
    "nextEvent": { "id": "jobs-2026-12-04", "kind": "jobs", "title": "US jobs report (November)", "releaseAt": "2026-12-04T13:30:00.000Z" },
    "eventRisk": { "eventId": "jobs-2026-12-04", "jumpSd": 0.018,
      "odds": [{ "leverage": 5, "long": 0, "short": 0 }, { "leverage": 10, "long": 0.00002403, "short": 0.00017332 },
               { "leverage": 20, "long": 0.0969331, "short": 0.11625892 }, { "leverage": 25, "long": 0.2239771, "short": 0.24209134 }],
      "safeLeverage": { "long": 14.54, "short": 13.63 } }
  }]
}
```

Units: funding rates are **fractions** (Phoenix quotes percent; Brace divides
by 100), positive = longs pay shorts; `openInterest` is in base units,
`openInterestUsd` at mark; `change24h` is a fraction.

## Market data: `/api/v1/markets/{symbol}/…`

For the trading terminal. Phoenix REST underneath, coalesced and cached per
instance, rate-limited per host, stale-served on transient errors.

| Route | Query | Returns | Cache |
|---|---|---|---|
| `candles` | `timeframe` = `1s 5s 1m 5m 15m 30m 1h 4h 1d` (default `1h`), `limit` ≤ 10,000 (default 500), `from`, `to` (ISO or ms) | `{ t, o, h, l, c, markO, markH, markL, markC, v, vq, trades, final }` oldest first; trade **and** mark OHLC (Phoenix liquidates on mark); the forming bar has `final: false` | 1–60 s by timeframe |
| `trades` | `limit` ≤ 1,000 (default 100) | `{ at, price, size, notional, side, signature, type }` newest first; `side` is the taker's | 2 s |
| `orderbook` | `depth` ≤ 500 (default 50) | `{ bids, asks, mid, spread, asOf }`, levels `[price, size]` best first | 1.5 s; last good book ≤ 10 s old if Phoenix throttles |

## `GET /api/v1/venue/risk`

Venue-wide event risk: every active trader in Phoenix's on-chain Global
Trader Index, every open position, quoted through each near-term release.
Per event: `oiUsd`, `atRiskUsd` / `atRiskPositions` / `atRiskTraders` (liq
odds above 5%), `expectedLiqUsd` (Σ notional × odds) and its quiet-day
counterpart, odds `bands`, `bySymbol` and the riskiest positions (`top`,
wallets shortened). `coverage` says how many wallets were read and sets the
scan's position notional beside Phoenix's own OI (`venueOiUsd`): liquidity
provider inventory is not in the trader index.

A scan reads ~130 wallets in ~2 minutes, so it never runs inside a request:
the route serves the last stored scan (`scannedAt`, `ageSeconds`) and, when it
is older than 15 minutes, refreshes it after responding. The first call on a
new deployment answers `202 {"status":"warming"}`. Cache: 60 s.

## `GET /api/v1/events`

| Query | Returns |
|---|---|
| (none) | upcoming: the macro slate plus equity earnings in the next 14 days |
| `all=1` | the full calendar: every 2026 jobs, CPI and Fed release (dates confirmed by a release-minute spike on Phoenix's mark), scheduled releases ahead (Fed decisions into 2028, the next jobs, CPI and GDP prints), and every earnings date Phoenix lists |
| `from`, `to` | range, ISO date/time or epoch ms, inclusive |
| `kind` | comma list: `jobs,cpi,fomc,gdp,pce,earnings,…` |

Each event carries `phase` (`upcoming` / `live` / `done`), its 90-minute
window and its source. Cache: 1 min.
