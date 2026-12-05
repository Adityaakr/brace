# Backtest: liq odds on two years of past releases

The live record (`/calibration`, [RECEIPTS.md](RECEIPTS.md)) scores quotes
Brace froze before real releases. It started in December 2026, so it is thin:
one settled release is one draw, because every position in a release moves
with the same print. This backtest asks the same question of the same engine
over two years of past releases, so the accuracy claim rests on more than one
event. Wherever it is shown, label it as a backtest, give its sample sizes,
and never add it to the live counts.

It extends the 2026-only touch study (`scripts/calibrate-jumps.mjs`,
`docs/calibration/touches-*.json`: 29 releases on Phoenix marks, touches of
fixed distances), which `/calibration` still shows: this one runs from
December 2024, scores the engine's own quotes rather than distances, adds a
public reference market for the year before Phoenix listed, and gives
intervals that treat each release as one unit of evidence.

`pnpm backtest` (`scripts/backtest.mts`) writes:

- `docs/calibration/backtest-windows.csv`: **the dataset**. One row per
  release window and its quiet control, per market and price source: the
  window's open, low, high and close, its coverage, the release minute's
  volatility spike (1-minute sources), the vol the model used, the market's
  realized vol over the 7 and 30 days before the window (every market, so a
  model on live vol can be rescored too), and why a window was left out. It
  does not depend on the model.
- `docs/calibration/backtest.json`: the current model's scores, read through
  `lib/backtest/dataset.ts` (typed, with sample-size helpers);
- `docs/calibration/backtest-quotes.csv`: every scored quote, one row each;
- `docs/calibration/backtest-excluded.txt`: every window left out, and why.

| Command | Network | What it does |
|---|---|---|
| `pnpm backtest` | yes, cached on disk (`.data/backtest-cache`) | fetch, replay, score, write all four files |
| `pnpm backtest --offline` | none, local cache only | the same from the cache |
| `pnpm backtest --windows` | none, no cache | re-quote the committed `backtest-windows.csv` with the **current** model and rescore. A model change (tails, fitted jumps, a vol source built from `rv_7d`/`rv_30d`) is scored on the same windows in a few seconds, with no network. |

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
  window records. The release window's excursions (`low/open − 1`,
  `high/open − 1`) against the quiet window's for the same market and release
  are the raw material for jump sizes per market and kind, and the quiet
  windows alone for the quiet tails. Fitting on these windows and scoring on
  the same windows is in sample: hold out releases (for example by date) when
  a fit is judged by its own backtest.
- **Read the scores:** `BACKTEST`, `backtestSeries()` and `headline()`
  (`lib/backtest/dataset.ts`) give each source's counts, Brier with its
  interval, buckets with intervals, and slices by kind, market and leverage,
  always with their sample sizes.

## Method

**Releases.** Every US CPI print, jobs report and Fed decision from
December 2024 to November 2026, the three kinds the live receipts score:
23 CPI, 23 jobs and 16 Fed (`lib/backtest/releases.ts`). CPI and jobs times
are 8:30 New York from the BLS release calendar, with the October and
November 2025 releases on the dates BLS rescheduled them to after the federal
shutdown. Fed times are Kalshi's settled `KXFEDDECISION` strike times
(2:00 New York). The script reports the BTC volatility spike in each release
minute, so a wrong date would show as a spike near 1.

**Positions.** No historical book of positions exists, so the backtest quotes
a fixed ladder for every market and release: isolated longs and shorts at 2x,
3x, 5x, 7x, 10x, 15x, 20x, 25x, 30x, 40x, 50x, 75x and 100x, up to each
market's max leverage. Maintenance margin is half the tier-1 initial margin,
Phoenix's current rule (`maintenanceBps` 5000). The liquidation distance is
the live engine's isolated distance.

**The quote.** `computeLiqOdds` (`lib/odds`), the function behind every live
quote, frozen at the window's open, 30 minutes before the release, with the
model's 90-minute window. Inputs, from data available at the time:

- vol (the default, `--vol=config`): SOL 70% and BTC 45% from config (the
  brief's fixed defaults, which the engine falls back to without a live
  estimate); every other market its realized 30-day vol from hourly
  closes, rounded to 1%, the method behind the live snapshot in
  `config/models.ts` (`scripts/realized-vols.mjs`), recomputed from the 30
  days before each window so no later price leaks in;
- the release jump from config (`jumpSdFor`), by kind and market.

**The outcome.** A quote is touched if the window's low (longs) or high
(shorts) between T−30 and T+60 reaches its level. Windows with under 90% of
their minutes (of their 15-minute bars on Phoenix), or a market listed on
Phoenix less than 14 days before the window, are left out and listed in
`backtest-excluded.txt`.

**Quiet control.** The same clock window on the nearest weekday 5 to 9 days
earlier with no scheduled US release (CPI, jobs, Fed, PPI or PCE), quoted with
the quiet model (no jump). It checks the diffusion half of the model and keeps
the event score honest: if quiet windows touched as often as release windows,
the jump would be doing nothing.

**Scores.** Brier score, log loss, Brier skill against the base rate,
reliability by bucket (0–1%, 1–5%, 5–10%, 10–25%, 25–50%, 50–100%), and
touches against expected touches. Quotes inside one release share one price
path, so intervals come from a **cluster bootstrap over releases**: 2,000
resamples of whole releases with a fixed seed, so the numbers reproduce.
"Informative" quotes are those of 1% or more: thousands of near-certain "no"
quotes at low leverage would otherwise flatter the Brier score.

## Sources

| Source | What | Span |
|---|---|---|
| Phoenix mark (`perp-api.phoenix.trade/v1/candles/{symbol}?timeframe=15m`, hourly for vol) | The price Phoenix liquidates on. BTC, ETH, SOL, HYPE, SPY, QQQ, NVDA, GOLD. | From each market's first trading day (BTC, ETH, SOL: Nov 18 2025; HYPE: Feb 2026; GOLD: May 2026; NVDA: Jun 2026; SPY, QQQ: Sep 2026), plus 14 days for a vol history |
| Binance spot (`data-api.binance.vision/api/v3/klines`, 1m, hourly for vol) | A public reference market for BTC, ETH and SOL with the full two years | Dec 2024 – Nov 2026 |

**Phoenix windows come from 15-minute mark candles.** Phoenix's public API
allows only a few calls a minute per IP, and one 1-minute call per window
made the first runs stall on rate limits. Every window starts and ends on a
15-minute edge (T−30 to T+60, releases at :00 or :30), so a 15-minute bar's
high and low are its minutes' extremes and the window's open, low, high and
close are unchanged. Checked against Phoenix's own 1-minute candles (BTC,
Nov 6 2026 jobs window: identical open 76,051, low 75,508, high 76,122) and in
`lib/backtest/backtest.test.ts`. One call per market and release covers the
quiet window and the release window together, and each market's hourly
history comes in 1,000-hour calls. Phoenix's daily candles before a listing
are flat backfill, so a market counts from its first day with trades.

The two are scored apart and never pooled. Phoenix's mark is what liquidates,
but its history starts at each listing. Binance spot covers every release but
is not the mark: its 1-minute wicks are a little wider than an index-based
mark, so it touches slightly more often than Phoenix would have.

## Results

Run on December 5, 2026: 11,392 quotes from 1,364 windows. 676 windows were
left out, all on Phoenix and all because the market was not listed yet (two
of them are quiet windows before a market's first day). The committed scores
(`backtest.json`) are those of the model in this tree: **v2.1.0**, with
Student-t(4) diffusion and release jumps fitted on 2026's releases, ×1.3 for
touches (`TOUCH_JUMP_FACTOR`, below), with a floor. v2.0.0 (the same without
the factor) is kept in the tables for comparison. Its inputs are the backtest's defaults: SOL and BTC at config vol, the
other markets at realized 30-day vol. For comparison, the same script and
dataset were run against **v1.0.0**, the engine before `798d01e` (Gaussian
diffusion, the brief's jumps). Its quotes match the first committed
`backtest-quotes.csv` byte for byte.

| | Binance spot (reference) | Phoenix mark |
|---|---|---|
| Markets | BTC, ETH, SOL | BTC, ETH, SOL, HYPE, GOLD, NVDA, SPY, QQQ |
| Releases | 62 (23 CPI, 23 jobs, 16 Fed), Dec 2024 – Nov 2026 | 32 (12 CPI, 12 jobs, 8 Fed), Dec 2025 – Nov 2026 |
| Release windows, quotes | 186 windows, 3,224 quotes | 159 windows, 2,482 quotes |

**Touched against expected.** Ratio 1 is calibrated, under 1 means the model
overstated the odds, over 1 means it understated them. Intervals are 95%,
resampling whole releases.

| | v1 | v2.0 | **v2.1 (committed)** | v2.0 at live-style vol (`--vol=ewma`) |
|---|---|---|---|---|
| **Binance, release windows** | 102 / 135.2 (0.75, 0.54–0.99) | 102 / 68.5 (1.49, 1.08–1.94) | 102 / 92.2 (**1.11, 0.80–1.45**) | 102 / 69.7 (1.46, 1.06–1.92) |
| before 2026 (33 releases; out of sample for v2's jumps) | 63 / 73.7 (0.85, 0.53–1.16) | 63 / 37.8 (1.67, 1.04–2.32) | 63 / 50.2 (1.25, 0.78–1.76) | 63 / 41.4 (1.52, 0.99–2.11) |
| 2026 (29 releases; v2's jumps fitted on these) | 39 / 61.5 (0.63, 0.34–0.98) | 39 / 30.6 (1.27, 0.69–1.98) | 39 / 42.0 (0.93, 0.50–1.47) | 39 / 28.3 (1.38, 0.75–2.14) |
| Binance, quiet windows | 41 / 11.9 (3.46, 1.70–5.80) | 41 / 18.0 (2.28, 1.12–3.77) | 41 / 18.0 (2.28, 1.12–3.77) | 41 / 23.7 (1.73, 0.93–2.87) |
| **Phoenix, release windows** | 45 / 70.8 (0.64, 0.33–0.96) | 45 / 35.3 (1.27, 0.68–1.93) | 45 / 49.3 (**0.91, 0.49–1.39**) | 45 / 33.2 (1.36, 0.73–2.07) |
| Phoenix, quiet windows | 19 / 5.2 (3.67, 0.79–7.48) | 19 / 8.6 (2.21, 0.47–4.53) | 19 / 8.6 (2.21, 0.47–4.53) | 19 / 9.4 (2.02, 0.51–4.37) |
| Brier, Binance release windows | 0.0266 (0.0209–0.0332) | 0.0269 (0.0196–0.0348) | 0.0267 (0.0200–0.0340) | 0.0263 (0.0193–0.0343) |
| Brier, Phoenix release windows | 0.0163 (0.0106–0.0231) | 0.0156 (0.0086–0.0236) | 0.0155 (0.0091–0.0229) | 0.0156 (0.0085–0.0236) |

Reliability, v2.1, release windows. Each cell gives the mean quote, then the
share touched, its 95% interval and the number of quotes (v2.0's 5–10% bucket
read 7.7% → 14.9% on Binance):

| Quoted | Binance spot | Phoenix mark |
|---|---|---|
| 0–1% | 0.05% → 0% (0–0%), 2,277 | 0.05% → 0.05% (0–0.2%), 1,926 |
| 1–5% | 2.2% → 2.6% (0.9–4.6%), 348 | 2.3% → 1.3% (0–3.4%), 233 |
| 5–10% | 7.7% → 10.8% (6.4–15.5%), 241 | 7.4% → 7.8% (2.4–14.1%), 141 |
| 10–25% | 17.5% → 18.1% (12.8–23.6%), 332 | 17.5% → 16.1% (8.8–23.4%), 174 |
| 25–50% | 26.7% → 26.9% (12–44%), 26 | 26.3% → 25% (0–57%), 8 |

By leverage, Binance spot release windows, longs and shorts together
(Phoenix's current tiers: BTC up to 40x, ETH and SOL up to 25x):

| Leverage | Quotes | v1 quoted | v2.0 quoted | v2.1 quoted | Touched (95%) |
|---|---|---|---|---|---|
| 2x–10x | 1,860 | ≤ 0.01% | ≤ 0.02% | ≤ 0.04% | 0 |
| 15x | 372 | 1.35% | 0.40% | 0.89% | 0.54% (0–1.3%) |
| 20x | 372 | 7.4% | 2.9% | 4.6% | 4.8% (2.4–7.5%) |
| 25x | 372 | 16.5% | 9.3% | 11.6% | 13.4% (10.2–17.2%) |
| 30x (BTC) | 124 | 8.8% | 2.9% | 5.1% | 5.6% (2.4–9.7%) |
| 40x (BTC) | 124 | 24.5% | 14.3% | 18.1% | 20.2% (14.5–26.6%) |

**What it says.**

- **v2.1 is calibrated on release windows, in both sources.** v2.0's fitted
  jumps measured each release's close-to-close move, but a liquidation is a
  touch, and prints overshoot their close inside the window. Scored against
  touches, the factor that calibrates the fitted jumps is about 1.45 on
  2024–25 Binance releases, 1.25 on 2026's and 1.2 on Phoenix's 2026 marks;
  v2.1 uses 1.3 (`TOUCH_JUMP_FACTOR`, `config/models.ts`). Binance went from
  1.49 to 1.11 (interval now spans 1), Phoenix from 1.27 to 0.91, and every
  reliability bucket from 1% up now holds its quote inside the interval. The
  factor was chosen on these windows, so the by-year split is the honest
  check: 1.25 before 2026, 0.93 in 2026. The rest of this section describes
  v2.0, the finding that led to it.

- **v1 overstated release odds; v2 understates them.** On Binance spot v1
  expected 135 touches through releases and 102 happened. v2 expects 68.5.
  At every leverage from 15x up, the touched share sits between v1's quote
  and v2's.
- **The understatement is clearest out of sample.** v2's jumps were fitted
  on 2026's releases. On the 33 releases before 2026, which the fit never
  saw, v2 expected 37.8 touches and 63 happened (ratio 1.67, 1.04–2.32). On
  2026's releases it is within noise (1.27, 0.69–1.98), and so is Phoenix's
  mark, which is nearly all 2026. Jump sizes fitted on one year of releases
  look too small for the year before.
- **The vol source is not the cause.** Quoting every market at the live
  estimator's vol (`--vol=ewma`) moves expected release touches from 68.5 to
  69.7 on Binance. The jump sizes drive the gap.
- **Quiet odds are still low, but less so.** Student-t tails raised the
  modeled quiet touches from 11.9 to 18.0 against 41 on Binance (ratio 3.5
  under v1, 2.3 under v2), and to 23.7 at live-style vol. A "N× a quiet day"
  multiple built on modeled quiet odds is still too large.
- **Brier barely moves** (0.0266 under v1, 0.0269 under v2 on Binance).
  Thousands of near-zero quotes dominate it, so judge calibration by the
  touched-against-expected ratios and the buckets.
- **Binance spot touches a little more than Phoenix's mark would.** Its
  1-minute wicks are wider than an index mark's. That is one reason the
  Binance ratios run higher than Phoenix's in 2026, but it cannot explain a
  gap that is larger before 2026 than in it.
- **Small markets say little.** HYPE, NVDA, SPY and QQQ have few windows and
  no touches. GOLD touched twice in its 16 releases, both times on a 25x
  long, quoted 0.17% and 1.7% by v2 (0.05% and 0.19% by v1).

## What this does and does not show

- **In-sample inputs.** v2's jumps were fitted on 2026's releases (29, on
  Phoenix marks), so its 2026 numbers are in sample. `byPeriod` in
  `backtest.json` scores the releases before 2026 apart: that is the
  out-of-sample test. v1's brief-era jump sizes were set in late 2026 with
  2026 in view, and ETH's jump scale (`MEASURED_EVENT_BETA`) was measured on
  2025–26 releases.
- **Live vol, approximately.** The live engine's EWMA runs on 1-minute marks
  (mostly the last week) plus 15-minute marks. The dataset's `ewma_3d` runs
  the same estimator on hourly closes. The two agree on the variance but not
  on microstructure noise, so take `--vol=ewma` as live-style, not live.
- **Today's tiers.** Leverage tiers and maintenance are Phoenix's current
  ones, applied to the past.
- **A ladder, not a book.** The positions are synthetic. Real books cluster at
  some leverages, so the live record weights buckets differently.
- **Kinds the live slate quotes, not every kind.** PPI, PCE and GDP are not
  replayed (the receipts loop does not quote them), and neither are earnings:
  there is no free after-hours 1-minute history for Phoenix's stock perps
  before their listing.
- **Touch, not liquidation.** A touch of the level is what the odds forecast.
  Phoenix's liquidation engine acts on the mark, so a touch on Binance is a
  close proxy, not a liquidation record.
