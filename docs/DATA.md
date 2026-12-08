# Data layer (brace-data)

This covers four things: the crowd odds behind the event pages and the Odds board; the market calendar; how markets usually react to each release; and the wallet's positions on every Solana venue and in prediction markets.

Every module lives in `lib/`. Each has a typed interface, recorded fixtures and tests. Pages and API routes only call the functions listed under each heading.

| Module | What it answers | Entry points | Route |
|---|---|---|---|
| `lib/crowd` | Market odds for an event or question, read as data (Brace trades on World and Phoenix): Jupiter Prediction Markets first, then Polymarket and Hyperliquid (Kalshi only with `KALSHI_PUBLIC_DISPLAY=1`, off by default) | `crowd().forEvent()`, `.forKey()`, `.board()`, `.touchLadders()`, `cachedEventCrowd()`, `cachedCrowdBoard()` | `GET /api/v1/crowd` |
| `lib/calendar` | What is scheduled, how much it matters, which markets it moves, and the source | `calendar(q)`, `liveCalendar(q)`, `cachedCalendar()`, `byDay()`, `nextRowFor()` | `GET /api/v1/calendar` |
| `lib/reactions` | How BTC, ETH and SOL usually move in the hour after a release | `reaction(kind, asset)`, `lastPrints()`, `reactionSentence()`, `measuredBeta()` | (static JSON) |
| `lib/venues` | A wallet's perp positions on Phoenix, Jupiter Perps, Pacifica, BULK and Bullet | `portfolio(address)`, `venues().read(venue, address)` | `GET /api/v1/positions/{address}` |
| `lib/venues/prediction` | A wallet's Jupiter prediction-market positions | `predictionSource().positions(address)` | `GET /api/v1/predictions/{address}` |

## Crowd odds (`lib/crowd`)

`CrowdMarket` is one question from one source. Its fields:

- `outcomes[]`: each with `label`, `prob`, `bid`, `ask` and `ref`.
- `headline`: one line, e.g. "Hold 95%" or "Most likely 0.3% (41%), median 0.3%".
- `source`, `asOf` (when Brace read it) and `stale` (a failing source served from cache).
- `url`, `volumeUsd`, `closesAt`, and `calendarKind`, which links the question to a slate event.

Sources, in order of preference. All of them are odds data: Brace never buys on them, and the pages label them "Odds data". Brace's venues are World (prediction markets, docs/WORLD.md) and Phoenix (perps).

- **Jupiter Prediction Markets** (`lib/crowd/jupiter.ts`, `https://api.jup.ag/prediction/v1`). `GET /events/search?query=` (cached 5 minutes) finds the catalog question; `pickHit` takes the open event whose title matches the entry's `jupiter.title` and closes first, so December's Fed decision gives way to January's once it closes. `GET /events/{id}?includeMarkets=true` gives the books; prices are micro-USD (`buyYesPriceUsd`, `sellYesPriceUsd`), and the YES mid is their mean. Each event is mapped onto the Gamma shape and through Polymarket's converter, so headlines, bucket order and history refs read the same; the market links to `https://jup.ag/prediction/<eventId>`. No key is needed (`JUPITER_API_KEY` raises the rate limit). Jupiter covers the Fed, BoC, SNB, ECB, BoE, BoJ, core CPI, core PCE, payrolls, unemployment, GDP, Broadcom's EPS and the shutdown question.
  - Jupiter's listings are Polymarket's books on Solana (`POLY-<id>`, the same CLOB token ids). So when Jupiter answers a question, the board drops Polymarket's copy of it; Polymarket's CLOB history still draws the 7-day chart through the shared token ids.
  - Jupiter has no headline CPI, crypto touch ladders or NFL games; those stay on Polymarket and Hyperliquid.
  - Jupiter's Kalshi markets are legacy: it refuses new buys on them (`kalshi_buys_disabled`) and does not re-serve live Kalshi odds, so Brace's Kalshi setting is unchanged.
- **Polymarket Gamma.** `/events?series_id=…&closed=false&order=endDate&ascending=true` returns the next open event of each recurring series (Fed 35, CPI 10007, jobs 10028, and so on; the full list is in `catalog.ts`). NFL games come from `/markets?sports_market_types=moneyline&tag_id=450`, because event payloads are about 1 MB per game. Price history comes from CLOB `/prices-history`.
- **Hyperliquid HIP-4.** POST `/info` with `outcomeMeta`, cached 5 minutes, and with `allMids`, cached for the TTL. It covers the Fed decision (question 545), BTC price touches and NFL winners.
- **Kalshi.** This is the existing `lib/markets` provider. Kalshi is not shown: its Data Terms forbid public display without written consent, so `KALSHI_PUBLIC_DISPLAY` is off by default and Kalshi is never called. Set `KALSHI_PUBLIC_DISPLAY=1` only once consent exists in writing.

Environment variables:

| Variable | Default | Effect |
|---|---|---|
| `KALSHI_PUBLIC_DISPLAY` | off | Only `1`, `true`, `yes` or `on` shows Kalshi, everywhere at once (crowd odds, the registry used by `liveEventOdds`, receipts). Leave it off: Kalshi's terms bar public display without written consent. |
| `CROWD_SOURCES` | `jupiter,polymarket,hyperliquid` (Kalshi last only when display is on) | Sets the order of preference for `pick: "best"`. |
| `CROWD_TTL_SECONDS` | 60 | Server cache lifetime, clamped to 5–600. |
| `JUPITER_API_KEY` | none | Optional; sent as `x-api-key` to raise Jupiter's rate limit. |

Event pages show the crowd's best source for the event (`cachedEventCrowd(kind, releaseAt, "best")`), labelled with its source and read time.

## Calendar (`lib/calendar`)

`CalendarRow` fields:

- `id`, `kind`, `category`, `title`, `short`
- `at`, `timeKnown`, `impact` (high, medium or low)
- `moves: { classes, symbols }`: the Phoenix markets the event moves; `rowMoves(row, symbol)` checks one market
- `source: { name, url }` and `verified` (official, data, secondary or rule)
- `consensus` and `prior` (this week only), `crowdKey`

The ten categories are rates, inflation, jobs-growth, supply, earnings, crypto, hours, commodities, politics and sports.

Where the rows come from:

- **`data/2026-12.ts`.** Every row has been checked against its publisher. These cover the Fed, BoC, SNB, ECB, BoE, BoJ and FOMC minutes; BLS and BEA releases; ISM, UMich and JOLTS; the 3-, 10- and 30-year auctions (TreasuryDirect); token unlocks (DefiLlama, Phoenix-listed tokens only); the Deribit quarterly expiry; holiday hours (NYSE); the Dec 12 funding deadline; and the NFL (ESPN).
- **`rules.ts`.** Generates the EIA crude report (Wednesdays 10:30 ET) and jobless claims (Thursdays 8:30 ET), including the holiday shifts.
- **Earnings.** Come from Phoenix market metadata. `lib/events/earnings-overrides.ts` corrects them where the company has announced a different date. Phoenix lists Micron (MU) on Dec 23, but Micron reports on Dec 17.
- **The macro slate.** `MACRO_CALENDAR` extends the rows into 2028.
- **Consensus and prior.** Overlaid from Forex Factory's weekly JSON, read at most once an hour. If that feed is unavailable the overlay is skipped and the dates still show, because dates never come from it.

### Refresh path

`pnpm calendar:check [--from YYYY-MM-DD --to YYYY-MM-DD]` re-reads BLS, BEA, TreasuryDirect, Phoenix, DefiLlama and Deribit. It reports each release as ok, missing or mismatched, and exits 1 on drift. It never edits the data files: a person adds the row, with its source, to `lib/calendar/data/`. Run it when you add a month and weekly through December. It found the Jan 7 trade release on its first run.

## How it usually moves (`lib/reactions`)

`pnpm reactions` regenerates `lib/reactions/reactions.json`. It takes about 27 s and makes 618 calls to Binance's public 1-minute klines.

For each release, the study measures the largest move either way in the hour after it, and compares that with the same clock hour a week earlier. It covers 22 CPI, 22 jobs, 15 Fed, 22 PPI and 22 PCE releases from Jan 2025 to Nov 2026, for BTC, ETH and SOL. Release dates come from BLS `bls.ics`, BEA `release_dates.json` and Kalshi `KXFEDDECISION`.

Median hour move, and the median for a quiet hour:

| | BTC | ETH | SOL | SOL quiet |
|---|---|---|---|---|
| CPI | 1.02% | 1.85% | 2.08% | 0.85% |
| Jobs | 0.92% | 1.26% | 1.54% | 1.04% |
| Fed | 0.90% | 1.67% | 1.96% | 0.90% |
| PPI | 0.63% | 1.08% | 1.13% | 0.99% |
| PCE | 0.61% | 1.26% | 1.57% | 0.86% |

The prices are Binance spot, not Phoenix marks, and any page that shows these numbers should say so.

On the model side:

- `config/models.ts` reads `MEASURED_EVENT_BETA`, the per-event multiple of BTC's move, for crypto assets without an explicit `JUMP_BETA`. ETH, for example, moves about 1.8× BTC on CPI.
- Pooled over Jan 2025 – Nov 2026, SOL measures about 2.0× BTC (`MEASURED_SOL_BETA`). Most of that excess is from 2025; in 2026 SOL moves about 1.3–1.7× BTC, on Binance and on Phoenix's mark. So `JUMP_BETA.SOL` stays at 1.5, which was brace-core's decision; docs/MODEL.md ("SOL relative to BTC") has both measurements.

## Positions across venues (`lib/venues`)

`VenuePosition` fields: `venue`, `symbol`, `side`, `sizeUsd`, `size`, `entry`, `mark`, `liq` (null when the venue reports none, with `liqNote` saying why), `leverage` (effective: notional ÷ the collateral backing it), `marginMode`, `collateralUsd` and `unrealizedPnl`.

| Venue | Endpoint | Notes |
|---|---|---|
| Phoenix | `lib/phoenix` `getAccount` | Liquidation −1 maps to null. Uses Phoenix's own 429 backoff. |
| Jupiter Perps | `GET perps-api.jup.ag/v1/positions?walletAddress=` | Isolated only. `size` is USD. Custody mints are mapped to SOL, ETH and BTC. |
| Pacifica | `GET api.pacifica.fi/api/v1/positions?account=`, `/account`, `/info/prices` | `bid` means long and `ask` means short. A negative liquidation price means none. Marks are one shared read every 10 s. |
| BULK | `POST mainnet-api1.bulk.trade/api/v1/account {type:"fullAccount",user}` | `size` is signed. `fairPrice` is the mark. `iso` marks isolated rows. 404 means no account. The fixture is built from the docs, because no public account with positions could be found. |
| Bullet | `GET tradingapi.bullet.xyz/fapi/v3/account?address=` | Binance FAPI shape. The OpenAPI spec is at `/docs/rest/openapi.json`. `leverage` is the user's maximum setting, so Brace computes effective leverage itself. Liquidation price `0` is flagged as "not proof of safety". 404 means no account. |

### Liq odds on other venues (`lib/venues/odds.ts`)

Jupiter Perps positions are priced by the same engine as Phoenix. The only
difference is where the distance comes from. On Phoenix, Brace computes it from
the margin state and tiers. On another venue it is the move from mark to that
venue's own reported liquidation price. After that the numbers come straight
from `lib/odds`:

- the window figure is `eventTouch`;
- the quiet day is `quietTouch`;
- the hold figure is `holdForDistance`.

They use the same vol, release jump, window and fat tails as every Phoenix
number. Each position is priced through the next release that moves it. A
release that does not move the asset leaves it at its quiet figure. A position
with no liquidation price gets no odds; Brace never invents a level for it.

Where it shows:

- The wallet and portfolio pages show the Jupiter Perps positions read-only
  under the Phoenix cards (`VenuePositions`).
- `GET /api/v1/positions/{address}` returns `odds` on every non-Phoenix
  position: `{ eventId, releaseAt, moved, distance, withEvent, quiet, hold }`.

Neutralize and Timeout act on Phoenix only.

Caching and failure handling:

- Each venue has its own `HttpClient`: a 15 s fresh cache, up to 5 minutes stale-on-error, coalescing, retries and a breaker.
- A 404 ("no account here") is remembered for 60 s, so a warm page asks nothing of the venues a wallet does not use.
- A venue that fails reports `error` in its snapshot. The other venues still answer.

## Prediction positions (`lib/venues/prediction`)

The source is `GET api.jup.ag/prediction/v1/positions?ownerPubkey=`, which needs no key. Prices and USD amounts are micro-USD strings.

Each position has:

- the event and outcome;
- `side`, `contracts`, `avgPrice`, `mark` and `valueUsd`;
- `payoutUsd`, which is $1 per contract;
- `status` (open, closed or settled) and `claimable`;
- `calendarKind` (fomc, cpi or jobs) when the event is on Brace's calendar.

Jupiter blocks US and South Korean IPs. Because of that, `vercel.json` pins `app/api/v1/predictions/[address]/route.ts` to `fra1` (Next 16.5 deprecates `preferredRegion`). A 403 or 451 response comes back as `geoBlocked`.

## Fixtures

All fixtures were recorded live on Dec 3 2026 and trimmed to the fields Brace reads:

- `lib/crowd/__fixtures__`: Gamma series, NFL moneylines, Hyperliquid `outcomeMeta` and `allMids`
- `lib/calendar/__fixtures__/ff-thisweek.json`
- `lib/venues/__fixtures__`: Jupiter Perps, Pacifica, Bullet, the docs-shaped BULK account, and Jupiter prediction

To re-record, fetch the URLs above and trim the output.
