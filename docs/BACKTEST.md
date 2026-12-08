# Backtest: liq odds on four years of past releases

The live record (`/calibration`, [RECEIPTS.md](RECEIPTS.md)) scores quotes
Brace froze before real releases. It started in December 2026, so it is thin:
one settled release is one draw, because every position in a release moves
with the same print. This backtest asks the same question of the same engine
over every scheduled US release since January 2023, on 43 markets, so the
accuracy claim rests on more than one event. Wherever it is shown, label it
as a backtest, give its sample sizes, and never add it to the live counts.

It extends the 2026-only touch study (`scripts/calibrate-jumps.mjs`,
`docs/calibration/touches-*.json`: 29 releases on Phoenix marks, touches of
fixed distances), which `/calibration` still shows, folded: this one scores
the engine's own quotes rather than distances, adds a public reference market
for the years before Phoenix listed, and gives intervals that treat each
release as one unit of evidence.

`pnpm backtest` (`scripts/backtest.mts`) writes:

- `docs/calibration/backtest-windows.csv`: **the dataset**. One row per
  release window and its quiet control, per market and price source: the
  window's open, low, high and close, its coverage, the release minute's
  volatility spike (1-minute sources), the vol the model used, the market's
  realized vol over the 7 and 30 days before the window (every market, so a
  model on live vol can be rescored too), and why a window was left out. It
  does not depend on the model.
- `docs/calibration/backtest-quotes.csv`: **every scored quote**, one row
  each: source, release, kind, market, window (event or quiet), leverage,
  side, liquidation distance, the quote `p` exactly as scored (4 significant
  digits), the same position's no-jump quote, touched or not, and the vol and
  jump inputs. Every score is a count over this file.
- `docs/calibration/backtest.json`: the current model's scores, read through
  `lib/backtest/dataset.ts` (typed, with sample-size helpers);
- `docs/calibration/backtest-excluded.txt`: every window left out, and why.

| Command | Network | What it does |
|---|---|---|
| `pnpm backtest` | yes, cached on disk (`.data/backtest-cache`, keyed by URL) | fetch, replay, score, write all four files |
| `pnpm backtest --offline` | none, local cache only | the same from the cache |
| `pnpm backtest --windows` | none, no cache | re-quote the committed `backtest-windows.csv` with the **current** model and rescore. A model change (tails, fitted jumps, a vol source built from `rv_7d`/`rv_30d`) is scored on the same windows, with no network. |

**Checked by tests.** `lib/backtest/view.test.ts` recounts every number in
`backtest.json` from `backtest-quotes.csv` (totals, Brier, log loss, every
bucket, kind, market, leverage, year and period, and the leave-one-out
baselines), re-quotes a spread of 60 committed windows with the model in the
tree and matches them to the CSV to the digit, and checks that every number
`/calibration` shows equals the committed data. A model change that is not
rescored, or a hand-edited number, fails `pnpm test`.

### Reusing the dataset

- **Rescore a model change:** change `config/models.ts` or `lib/odds`, run
  `pnpm backtest --windows`, compare `backtest.json` before and after. Same
  windows, same releases, same bootstrap seed, so a difference is the model's.
- **Score another vol source:** `--vol=rv7`, `--vol=rv30` or `--vol=ewma`
  quotes every market at that column (`ewma_3d` is the live v2 estimator,
  `ewmaVol` in `lib/phoenix/vol.ts`, run on the window's hourly closes rather
  than 1-minute marks). All three are measured on the hours before the
  window, so nothing later leaks in. `--out=<dir>` writes the scores
  somewhere other than `docs/calibration`, so variants can sit side by side.
- **Fit from it:** `parseWindows` (`lib/backtest/windows.ts`) returns typed
  window records; `parseQuotes` (`lib/backtest/quotes.ts`) the quotes. The
  release window's excursions (`low/open − 1`, `high/open − 1`) against the
  quiet window's for the same market and release are the raw material for
  jump sizes per market and kind. Fitting on these windows and scoring on the
  same windows is in sample: hold out releases (for example by date) when a
  fit is judged by its own backtest.
- **Read the scores:** `BACKTEST`, `backtestSeries()` and `headline()`
  (`lib/backtest/dataset.ts`) give each source's counts, Brier with its
  interval, buckets with intervals, and slices by kind, market, leverage,
  year and period, always with their sample sizes; `calibrationView()`
  (`lib/backtest/view.ts`) is what the page renders.

### Charts: /proof, market and event pages

The same backtest, drawn. `pnpm backtest:charts` (`scripts/backtest-charts.mts`,
offline, under a second) cuts the two CSVs into what the charts draw:

- `docs/calibration/proof.json`, for [/proof](https://bracemarkets.com/proof#backtest):
  touched, expected (the sum of the quotes), quotes and squared error per
  release and price source; BTC, ETH and SOL at every release with the
  window's open, low, high and close and the 20x long and short quotes; each
  market's ladder distances; touched against expected per market and release
  type with a 95% interval (whole releases resampled, fixed seed); and the
  release windows that touched most beyond their quotes, and those that
  touched nothing against the most expected, each with its candles URL.
- `docs/calibration/moves.json`, for the market and event pages: per market
  and release type, how many windows fell in each move-size bin (largest
  drop and largest rise from the open), the median and largest move, the
  quiet control's median, and touched out of quoted at 5x, 10x, 20x and 50x.
  Binance spot where the market has a pair, Phoenix's mark otherwise.

What each page draws, all server-rendered SVG with HTML labels (no client
JS, fixed heights, CSS-only tabs), every chart titled with its source,
window, period, model version and run date:

| Page | Charts |
|---|---|
| [/proof](https://bracemarkets.com/proof#backtest) | Headline strip; the running record (levels touched against touches expected, release by release, the fit periods shaded, each release's excess as a bar, CPI/jobs/Fed or all six types) with release statistics (releases with a touch, runs above and below expected, worst and most overstated release); the metric panel per price source (sample, outcome, Brier and log loss with intervals, Brier skill, Brier against the hindsight lookup and the no-jump quote, quote-weighted calibration error with and without the sub-1% quotes, CPI/jobs/Fed and out-of-sample ratios); BTC, ETH and SOL at every release (price, the window's range against the 20x liquidation prices, the quoted 20x odds with touches marked); market × release type; the worst misses either way, linked to their candles; the live receipts timeline from the receipts store |
| [/markets/SOL](https://bracemarkets.com/markets/SOL) (any scored market) | How it moved through past releases, per release type: the move histogram against the liquidation distance of each leverage, and quoted against touched per leverage and side |
| [/e/next](https://bracemarkets.com/e/next) (CPI, jobs, Fed, PCE, GDP, PPI) | Every past release of that type for the markets it moves, the same histogram and table |
| [/calibration](https://bracemarkets.com/calibration#out-of-sample) | Through time: the running record on Binance spot and on Phoenix's mark |

A tab needs at least 8 windows; fewer is an anecdote, not a distribution.
The receipts timeline is the only live part: it reads the receipts store and
says when a release has no receipt on record instead of drawing one.

**Checked by tests.** `lib/backtest/proof.test.ts` rebuilds both files from
the CSVs and requires them to match the committed copies, checks that the
per-release totals add up to `backtest.json`'s (quotes, touches, expected
and Brier, both sources and tiers), that the BTC/ETH/SOL paths and 20x
quotes are the CSVs' and that a touch means the path reached the level,
recounts the market × release-type cells and the level touches, and tests
the calculations (running totals, runs, calibration error, heat steps, bins,
miss ranking). `e2e/proof-board.spec.ts` checks the board, its tabs and
candles links, that it never overflows sideways on desktop or phone, and the
market page's section.

## Method

**Releases.** 228 scheduled US releases from January 6, 2023 to December 4,
2026 (`lib/backtest/releases.ts`), each date read from its publisher:

| Kind | Releases | Time (New York) | Source | Quoted as |
|---|---|---|---|---|
| CPI | 46 | 8:30 | BLS news-release archive and calendar | `cpi`, jumps fitted on 2026 |
| Jobs report | 47 | 8:30 | BLS | `jobs`, fitted |
| Fed decision | 31 | 2:00 pm statement | federalreserve.gov FOMC calendars | `fomc`, fitted |
| PCE (personal income and outlays) | 46 | 8:30 (10:00 on Nov 27, 2024) | BEA schedule, then BEA `release_dates.json` (exact UTC) | `pce`, the engine's prior jump |
| GDP advance estimate | 12 | 8:30 | BEA schedule and GDP news archive | `gdp`, prior |
| PPI | 46 | 8:30 | BLS | `other`, the engine's generic release jump (PPI is not on the live slate) |

CPI, jobs and Fed are the kinds the live receipts score and the headline
series; PCE, GDP and PPI are scored apart, as a second tier. October and
November 2025 releases are on the dates BLS and BEA rescheduled them to
after the federal shutdown. In 2026 BEA published four GDP advance estimates
in the same minute as PCE: each such minute is replayed once, as PCE, and
noted (`also`). Each release minute's BTC volatility spike is in
`backtest.json`, so a wrong date would show as a spike near 1. Every date was
read from the publisher on December 8, 2026: BLS's news-release archive
(through the Internet Archive, since bls.gov refuses scripts) and calendar,
federalreserve.gov's FOMC calendars, BEA's archived release schedules for
2023–24 and its `release_dates.json` for 2025–26.

**Markets.** Every Phoenix crypto market whose Binance USDT pair is the same
asset (39: BTC, ETH, SOL, XRP, DOGE, BNB, ADA, AVAX, LINK, LTC, NEAR, SUI,
AAVE, UNI, TRX, XLM, ARB, FIL, FET, RENDER, WLD, JUP, JTO, ENA, TAO, ONDO,
CRV, ZEC, kPEPE, kSHIB, kBONK, VIRTUAL, RAY, ORCA, ZRO, PUMP, XPL, MORPHO,
HYPE) on Binance spot, each from January 2023 or 14 days after its pair
listed; and 14 markets on Phoenix's own mark (BTC, ETH, SOL, HYPE, SPY, QQQ,
NVDA, GOLD, XRP, DOGE, SUI, BNB, LINK, AVAX), each from 14 days after its
Phoenix listing. 43 markets in all. Left out of the Binance source: LIT
(Binance's LIT is Litentry, Phoenix's is Lighter), CHIP, MEGA, MET and AERO
(pairs that could not be matched to Phoenix's asset with certainty), MON
(too little history), and the markets with no Binance pair. Phoenix's other
stock, FX and commodity perps are not scored (see the gaps below).

**Positions.** No historical book of positions exists, so the backtest quotes
a fixed ladder for every market and release: isolated longs and shorts at 2x,
3x, 5x, 7x, 10x, 15x, 20x, 25x, 30x, 40x, 50x, 75x and 100x, up to each
market's max leverage in Phoenix's December 3, 2026 snapshot. Maintenance
margin is half the tier-1 initial margin, Phoenix's current rule
(`maintenanceBps` 5000). The liquidation distance is the live engine's
isolated distance.

**The quote.** `computeLiqOdds` (`lib/odds`), the function behind every live
quote, frozen at the window's open, 30 minutes before the release, with the
model's 90-minute window. Inputs, from data available at the time:

- vol (the default, `--vol=config`): SOL 70% and BTC 45% from config (the
  brief's fixed defaults, which the engine falls back to without a live
  estimate); every other market its realized 30-day vol from hourly
  closes, rounded to 1%, recomputed from the 30 days before each window so
  no later price leaks in;
- the release jump from config (`jumpSdFor`), by kind and market.

Each quote is written to `backtest-quotes.csv` rounded to 4 significant
digits and scored as written, so the file alone reproduces every score.

**The outcome.** A quote is touched if the window's low (longs) or high
(shorts) between T−30 and T+60 reaches its level. Windows with under 90% of
their minutes (of their 15-minute bars on Phoenix), or a market with under
14 days of history before the window, are left out and listed in
`backtest-excluded.txt`.

**Quiet control.** The same clock window on the nearest weekday 5 to 9 days
earlier with no scheduled release of any of the six kinds, quoted with the
quiet model (no jump). It checks the diffusion half of the model and keeps
the event score honest: if quiet windows touched as often as release windows,
the jump would be doing nothing. Two jobs reports (August 4, 2023 and
February 7, 2025) have no such weekday and no quiet window.

**Scores.** Touches against expected touches, reliability by bucket (fine
buckets 0–0.5–1–2–4–7–10–15–20–30–50–100%, and the coarse ones the live
record uses), Brier score and log loss (forecasts clamped to 0.01%–99.99%,
as the live receipts do). Quotes inside one release share one price path, so
intervals come from a **cluster bootstrap over releases**: 2,000 resamples of
whole releases with a fixed seed, so the numbers reproduce. "Informative"
quotes are those of 1% or more: thousands of near-certain "no" quotes at low
leverage would otherwise flatter the Brier score.

**Baselines.** Three naive forecasts of the same quotes, each built
leave-one-release-out so it never sees the release it forecasts: the base
rate (the share of all quotes touched in every other release), the same
market and leverage's touched share in every other release (falling back to
the base rate where a market has no other release), and the model's own
no-jump quote. Differences in Brier and log loss come with paired cluster
bootstrap intervals.

**Out of sample.** v2's release jumps were fitted on 2026's releases, and
the ×1.3 touch factor (`TOUCH_JUMP_FACTOR`) was chosen on December 2024 –
November 2026 windows. Releases before December 2024 informed neither, so
they are the clean test (`bySample` in `backtest.json`: `pre-fit`,
`touch-fit`, `jump-fit`).

## Sources

| Source | What | Span |
|---|---|---|
| Binance spot (`data-api.binance.vision/api/v3/klines`, 1-minute for windows, hourly for vol) | A public reference market for 39 of Phoenix's crypto markets, back to January 2023 | Jan 2023 (or the pair's listing) – Dec 4, 2026 |
| Phoenix mark (`perp-api.phoenix.trade/v1/candles/{symbol}?timeframe=15m`, hourly for vol) | The price Phoenix liquidates on, for 14 markets | From each market's first trading day (BTC, ETH, SOL: Nov 18, 2025), plus 14 days for a vol history |
| BLS, BEA, Federal Reserve | Release dates and times | Read December 8, 2026 (`lib/backtest/releases.ts` names each page) |

Both price APIs are public and need no key. Every call is cached on disk by
URL, and every window's URL is reproducible from its row
(`binanceKlinesUrl`, `phoenixCandlesUrl` in `lib/backtest/quotes.ts`):
`/calibration` links each recent quote to the candles it was checked on.

**Phoenix windows come from 15-minute mark candles.** Phoenix's public API
allows only a few calls a minute per IP. Every window starts and ends on a
15-minute edge (T−30 to T+60, releases at :00 or :30), so a 15-minute bar's
high and low are its minutes' extremes and the window's open, low, high and
close are unchanged. Checked against Phoenix's own 1-minute candles (BTC,
Nov 6, 2026 jobs window: identical open 76,051, low 75,508, high 76,122) and
in `lib/backtest/backtest.test.ts`. Phoenix's daily candles before a listing
are flat backfill, so a market counts from its first day with trades.

The two sources are scored apart and never pooled. Phoenix's mark is what
liquidates, but its history starts at each listing. Binance spot covers
every release but is not the mark: its 1-minute wicks are a little wider
than an index-based mark, so it touches slightly more often than Phoenix
would have.

## Results

Fetched from the public APIs on December 8, 2026 (14,767 Binance and 663
Phoenix calls in 40 minutes, plus 893 responses cached by earlier runs since
December 5; every response is cached by URL) and scored the same day with the model in
this tree, **v2.1.0**: Student-t(4) diffusion, release jumps fitted on 2026's
releases ×1.3 for touches (`TOUCH_JUMP_FACTOR`), with a floor. Inputs are the
backtest's defaults: SOL and BTC at config vol, every other market at its
realized 30-day vol. 24,168 windows, 152,910 quotes: 76,998 in release
windows and 75,912 in quiet controls, across 228 releases and 43 markets.
Left out, each listed in `backtest-excluded.txt`: on Binance, 3,475 windows
before a pair listed, 78 with no quiet weekday nearby and 21 under 90%
coverage; on Phoenix, 5,397 before a market listed and 28 with no quiet
weekday.

| | Binance spot (reference) | Phoenix mark |
|---|---|---|
| Markets | 39 crypto | 14 (10 crypto, GOLD, NVDA, SPY, QQQ) |
| CPI, jobs, Fed (headline) | 124 releases, Jan 2023 – Dec 2026, 3,902 windows, 38,372 quotes | 33 releases, Dec 2025 – Dec 2026, 272 windows, 3,702 quotes |
| PCE, GDP, PPI (second tier) | 104 releases, 3,252 windows, 32,018 quotes | 26 releases, 213 windows, 2,906 quotes |

**Touched against expected.** Ratio 1 is calibrated, under 1 means the model
overstated the odds, over 1 means it understated them. Intervals are 95%,
resampling whole releases.

| CPI, jobs and Fed | Binance spot | Phoenix mark |
|---|---|---|
| **All release windows** | 489 / 387.1 (**1.26**, 0.96–1.62) | 49 / 57.0 (**0.86**, 0.47–1.32) |
| Jan 2023 – Nov 2024 (out of sample: no fit saw these) | 290 / 172.1 (1.68, 1.09–2.37), 61 releases | not listed |
| Dec 2024 – Dec 2025 (touch factor chosen with these in view) | 119 / 119.6 (0.99, 0.61–1.55), 33 releases | 7 / 4.4, 3 releases |
| 2026 (jumps fitted on these) | 80 / 95.3 (0.84, 0.45–1.31), 30 releases | 42 / 52.6 (0.80, 0.42–1.29), 30 releases |
| CPI | 246 / 199.2 (1.23, 0.77–1.73), 46 releases | 24 / 29.8 (0.81, 0.30–1.32) |
| Jobs | 110 / 144.9 (0.76, 0.49–1.07), 47 releases | 19 / 21.2 (0.90, 0.24–1.72) |
| Fed | 133 / 42.9 (**3.10, 1.91–4.61**), 31 releases | 6 / 5.9 (1.01, 0.16–2.23) |
| Quiet windows | 174 / 86.1 (2.02, 1.27–2.97) | 19 / 9.6 (1.98, 0.49–3.98) |
| Brier (95%) | 0.0113 (0.0087–0.0144) | 0.0114 (0.0070–0.0174) |
| Log loss | 0.0456 | 0.0426 |

| PCE, GDP and PPI | Binance spot | Phoenix mark |
|---|---|---|
| PCE | 81 / 72.7 (1.11, 0.66–1.58), 46 releases | 9 / 11.9 (0.75, 0.16–1.46) |
| GDP advance estimate | 12 / 13.5 (0.89, 0.16–1.95), 12 releases | 0 / 0.6, 1 release |
| PPI | 79 / 66.6 (1.19, 0.52–2.37), 46 releases | 10 / 9.4 (1.07, 0.31–1.85) |

Reliability, CPI, jobs and Fed release windows. Mean quote, then the share
touched with its 95% interval and the number of quotes:

| Quoted | Binance spot | Phoenix mark |
|---|---|---|
| under 0.5% | 0.04% → 0.10% (0.04–0.17%), 31,459 | 0.03% → 0.03% (0–0.12%), 2,923 |
| 0.5–1% | 0.72% → 1.3% (0.32–2.6%), 996 | 0.73% → none, 78 |
| 1–2% | 1.5% → 2.0% (0.99–3.4%), 1,374 | 1.5% → 0.65% (0–2.0%), 153 |
| 2–4% | 2.8% → 3.9% (2.4–5.6%), 1,561 | 2.7% → 0.70% (0–2.2%), 142 |
| 4–7% | 5.4% → 5.8% (3.8–8.3%), 1,154 | 5.5% → 4.7% (0–12%), 106 |
| 7–10% | 8.6% → 13% (10–17%), 719 | 8.6% → 10% (4.1–17%), 100 |
| 10–15% | 12% → 13% (9.7–17%), 558 | 12% → 7.6% (1.5–14%), 79 |
| 15–20% | 17% → 18% (13–25%), 195 | 18% → 23% (6.7–42%), 31 |
| 20–30% | 22% → 24% (18–29%), 354 | 22% → 20% (9.1–30%), 90 |
| 30–50% | 30% → none, 2 | none |

By leverage, CPI, jobs and Fed, longs and shorts together. Each market is
quoted up to its own maximum (28 of the 39 go to 10x or more; BTC 40x, ETH
and SOL 25x):

| Leverage | Binance: quoted → touched (95%), quotes, markets | Phoenix: quoted → touched, quotes |
|---|---|---|
| 5x | 0.06% → 0.13% (0.03–0.27%), 7,804, 39 | 0.00% → 0, 544 |
| 10x | 2.5% → 3.0% (2.0–4.2%), 5,876, 28 | 0.63% → 0, 544 |
| 15x | 4.5% → 4.2% (3.0–5.6%), 1,224, 5 | 1.6% → 0.90%, 334 |
| 20x | 4.4% → **6.6%** (4.7–8.7%), 744, 3 | 3.2% → 2.8%, 284 |
| 25x | 11% → **15%** (13–18%), 744, 3 | 10% → 9.9%, 232 |
| 30x (BTC) | 5.2% → 7.7% (4.4–11%), 248, 1 | 5.2% → 6.1%, 66 |
| 40x (BTC) | 18% → 22% (17–27%), 248, 1 | 18% → 17%, 66 |

**Against baselines** (CPI, jobs and Fed, leave-one-release-out, paired
intervals over releases):

| Baseline | Binance: Brier model / baseline, difference (95%) | Phoenix |
|---|---|---|
| Base rate | 0.0113 / 0.0126, −0.0013 (−0.0017 to −0.0008): model better | 0.0114 / 0.0131, −0.0017 (−0.0034 to −0.0001): model better |
| No release jump (the model's own quiet quote) | 0.0113 / 0.0122, −0.0009 (−0.0013 to −0.0005): model better | 0.0114 / 0.0126, −0.0012 (−0.0028 to +0.0002): tie |
| Same market and leverage, every other release | 0.0113 / 0.0114, −0.00002 (−0.00022 to +0.00020): tie | 0.0114 / 0.0120, −0.0006 (−0.0013 to +0.0001): tie |

Log loss tells the same story: model 0.0456 against 0.0685 (base rate), 0.0567
(no jump) and 0.0473 (same market and leverage) on Binance.

**What it says.**

- **On the headline releases the model is within noise in both sources**,
  1.26 on Binance (interval 0.96–1.62) and 0.86 on Phoenix's mark. Every
  Binance bucket but 7–10% holds its mean quote inside its interval (8.6%
  quoted, 13% touched there), and every Phoenix bucket with a touch but 2–4%
  (2.7% quoted, 0.70% touched).
- **Out of sample it ran low.** On the 61 releases before December 2024,
  which neither the jump fit nor the touch factor saw, it expected 172
  touches and 290 happened (1.68, 1.09–2.37): jumps fitted on 2026's
  releases were too small for 2023–24's. In the periods the fits saw, 0.99
  and 0.84.
- **Fed meetings are the clearest miss**, 3.10 on Binance. But the Fed's quiet
  control, the same 2 pm New York clock a week earlier, ran 3.06 too, and the
  release windows touched 1.9 times as often as their quiet controls, as the
  model expected (1.9). The miss is the hour, not the jump: the 1:30–3:00 pm
  New York window runs busier than the model's flat daily vol even with no
  release. CPI and jobs windows (8:00–9:30 New York) are within noise.
- **Quiet windows touch about twice as often as modeled**: 2.02 on Binance
  (1.27–2.97), and the same ratio on Phoenix's mark with a wider interval
  (1.98, 0.49–3.98). A "N× a quiet day" multiple built on modeled quiet odds
  overstates what the release adds.
- **Markets:** SOL (115 against 50.2) and BTC (82 against 62.6) are quoted
  at config vol (70% and 45%), what the engine falls back to without a live
  estimate, and both touched more than quoted; live quotes use Phoenix's own
  marks instead. AVAX, CRV, kBONK and ENA also ran above their intervals; XRP
  (8 against 22.8) below.
- **20x and 25x on Binance** (BTC, ETH and SOL) were touched more than
  quoted (6.6% against 4.4%, 15% against 11%); on Phoenix's mark the same
  tiers are within noise.
- **The model beats the base rate and its own no-jump quote**, but a lookup
  table of each market and leverage's touched share in every other release
  scores the same Brier. That table uses later releases too, so no live
  forecaster could have had it; it is a high bar, and the model does not
  clear it.
- **Brier is flattered by easy quotes**: 85% of the Binance release-window
  quotes are under 1% and almost never touched. Judge calibration by touched
  against expected, the buckets and the baselines.

**The previous run** (December 5, 2026, BTC, ETH and SOL on Binance from
December 2024, commit `dc8660ba`) compared v1 (0.75), v2.0 (1.49) and v2.1
(1.11) on 62 releases. That run is how v2.1's ×1.3 touch factor was chosen;
its tables are in this file's history.

## What this does and does not show

- **In-sample inputs.** v2's jumps were fitted on 2026's releases and the
  touch factor was chosen on December 2024 – November 2026 windows, so only
  the `pre-fit` period (January 2023 – November 2024) is out of sample.
  ETH's jump scale (`MEASURED_EVENT_BETA`) was measured on 2025–26 releases.
- **Release dates are checked, not assumed.** Each release minute's BTC
  volatility spike is in `backtest.json`: the largest 1-minute high-low range
  in the three minutes after the release over the window's median minute
  (median 5.8× across the 228 releases, every Fed decision 2.2× or more). The
  lowest is PCE on November 27, 2024 (1.1×), at 10:00 New York per BEA's
  schedule, an hour and a half after BEA's GDP estimate that morning: a quiet
  print, not a wrong date.
- **Today's tiers.** Leverage tiers and maintenance are Phoenix's December 3,
  2026 ones, applied to the past.
- **A ladder, not a book.** The positions are synthetic. Real books cluster at
  some leverages, so the live record weights buckets differently.
- **Touch, not liquidation.** A touch of the level is what the odds forecast.
  Phoenix's liquidation engine acts on the mark, so a touch on Binance is a
  close proxy, not a liquidation record.
- **Not covered:**
  - token unlocks: the calendar's unlock dates come from DefiLlama, whose
    unlock history API is paid (HTTP 402 on December 8, 2026), and no free
    source has timestamped past unlocks;
  - earnings: no free after-hours 1-minute history for the stock perps before
    their Phoenix listings;
  - funding times and option expiries: the model adds no jump for either, so
    a window around one is quoted as a quiet window, which the quiet
    controls already score;
  - 72 of Phoenix's 115 markets (December 3, 2026 list): 49 stock and ETF
    perps, 3 commodities and 3 FX pairs, of which only GOLD, NVDA, SPY and QQQ
    are scored, on Phoenix's mark since listing; and 17 crypto markets with
    no Binance USDT pair that is certainly the same asset.

`/calibration` shows all of this, with the weak spots and gaps read off the
same data; `lib/backtest/view.test.ts` fails if the page and the committed
files disagree.
