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
resolved to the owner; `resolvedFrom` says so). Cache: 15 s. If Phoenix is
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

## `GET /api/v1/events[?all=1]`

The slate: upcoming macro releases (jobs, Fed, CPI) plus equity-perp earnings
from Phoenix market metadata. `all=1` includes past events. Cache: 1 min.
