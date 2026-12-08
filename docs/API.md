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

Liq odds for a hypothetical isolated position, three ways (model v2,
docs/MODEL.md): through the whole hold, through the release window, and what
the crowd's price ladders imply. The calculator behind embeds. Cache: 1 min
fresh, 5 min stale.

| Param | Required | Example |
|---|---|---|
| `symbol` | yes | `SOL` (any Phoenix market) |
| `side` | yes | `long` / `short` |
| `leverage` | yes | `20` (1–200) |
| `event` | no | `fed-2026-12-09` (default: the next release that moves this market) |
| `price` | no | `64.8` (default: Phoenix's mark) |
| `notional` | no | `10000` (picks the leverage tier) |

A live answer (Dec 5, 2026, abridged):

```json
{
  "event": { "id": "fed-2026-12-09", "title": "Fed decision", "releaseAt": "2026-12-09T19:00:00.000Z" },
  "holdThrough": 0.47875,
  "window": 0.00278681, "releaseAdds": 0.00019811,
  "hold": { "from": "2026-12-05T13:02:45.907Z", "to": "2026-12-09T20:00:00.000Z", "hours": 102.95, "releases": ["fed-2026-12-09"],
            "method": "monte-carlo", "paths": 20000, "seed": 20261205, "stderr": 0.003532 },
  "crowd": { "venue": "polymarket", "venueLabel": "Polymarket", "market": "SOL this week", "url": "https://polymarket.com/event/…",
             "probability": 0.69281, "volume": 115363, "asOf": "2026-12-05T13:02:39.827Z", "closesAt": "2026-12-07T05:00:00.000Z",
             "impliedVol": 2.3815, "nearest": { "strike": 50, "direction": "down", "prob": 0.5005 }, "strikesUsed": 5 },
  "crowdNote": null, "disagreement": false,
  "risk": { "band": "critical", "label": "Severe", "basis": "holdThrough" },
  "holdSafeLeverage": [{ "target": 0.01, "distance": 0.404898, "maxLeverage": 2.4 }, { "target": 0.05, "distance": 0.262266, "maxLeverage": 3.61 }, { "target": 0.1, "distance": 0.206812, "maxLeverage": 4.49 }],
  "symbol": "SOL", "side": "long", "leverage": 10, "maintenanceRate": 0.02, "marketMaxLeverage": 25,
  "distance": 0.081633, "liquidationPrice": 49.371429,
  "withEvent": 0.00278681, "quiet": 0.0025887018, "multiple": 1.08,
  "shockScenario": { "withEvent": 0.00313158, "jump": [{ "weight": 0.85, "mean": 0, "sd": 0.00825 }, { "weight": 0.15, "mean": 0, "sd": 0.020625 }] },
  "safeLeverage": [{ "target": 0.01, "distance": 0.058954, "maxLeverage": 12.86 }, { "target": 0.05, "distance": 0.037484, "maxLeverage": 17.63 }],
  "inputs": { "annualVol": 1.359132, "jumpSd": 0.00825, "windowMinutes": 90, "releaseOffsetMinutes": 30, "method": "closed-form",
              "volSource": "realized", "vol": { "method": "ewma", "halfLifeDays": 3, "lookbackDays": 30, "samples": 12119, "bars": "1m+15m", "asOf": 1796475720000 },
              "tailDf": 4, "jumpSource": "floor", "modelVersion": "2.1.0" },
  "modelVersion": "2.1.0"
}
```

| Field | Meaning |
|---|---|
| `holdThrough` | Odds the liquidation price trades from now to the end of the event's window, through every release on the way (`hold.releases`). The headline; `risk` reads it (Low under 1%, Watch under 5%, High under 25%, Severe above). |
| `window` (= legacy `withEvent`), `quiet`, `releaseAdds` | The 90-minute release window, the same window with no release, and the difference. |
| `crowd` | Prediction-market odds for the same price over the same hold: one touch vol fitted to the ladder nearest the hold's end, evaluated at the liquidation distance. `null` with `crowdNote` when the ladder traded under $10k, no strike sits within 2× of the liquidation distance, or no ladder lists the market. |
| `disagreement` | `true` when model and crowd differ by more than 2× (and either is over 0.5%); `null` without a crowd price. |
| `holdSafeLeverage[i]` | The highest leverage whose odds through the same hold stay at or under `target` (capped at the market's max). `safeLeverage` is the same for the release window only. |
| `inputs` | Everything the number used: `volSource` is `realized` (live EWMA of Phoenix marks, described by `vol`) or `config` (Phoenix had no data), `tailDf` the Student-t degrees of freedom, `jumpSource` fitted, scaled, floor or prior. |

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
odds above 25%, `threshold: 0.25`), `expectedLiqUsd` (Σ notional × odds) and its quiet-day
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

## `GET /stats`

Brace's usage over the last seven UTC days, today included: `wallets`
(distinct wallets whose positions were read and priced for someone),
`walletViews`, `quotes` (liq-odds quotes served: one per position per release
on a wallet page or `/api/v1/wallet`, one per `/api/v1/odds` answer),
`phoenixOrders` (user-signed Phoenix transactions Brace relayed that
confirmed) and `worldHedges` (World hedges landed), each order and hedge
counted once by its signature. Then `byDay`, one row per day, and `shards`.

Counts live in memory per server instance and are written to the store as
one file per instance per day (`usage/<day>/<instance>.json`), at most once a
minute and at once for a signature, so no write races another. Wallets and
signatures are kept as 16-hex HMAC-SHA256 digests (`USAGE_SALT`), enough to
count distinct ones and never to list them. Share images and crawlers are not
counted; `/api/v1/wallet` is CDN-cached for 15 s, so it counts origin reads.
Cache: 60 s.

```json
{ "v": 1, "from": "2026-11-29", "to": "2026-12-05", "days": 7,
  "wallets": 1, "walletViews": 2, "quotes": 169, "phoenixOrders": 0, "worldHedges": 0,
  "byDay": [{ "day": "2026-12-05", "wallets": 1, "walletViews": 2, "quotes": 169, "phoenixOrders": 0, "worldHedges": 0 }],
  "shards": 2, "asOf": "2026-12-05T13:52:11.000Z" }
```
