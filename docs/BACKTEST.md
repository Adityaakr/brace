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
- **Score another vol source:** `scoreWindow` (`scripts/backtest.mts`) quotes
  SOL and BTC at config vol and every other market at its `vol`. A live-vol
  model is scored by passing the window's `rv7` or `rv30` (or a blend) as
  `annualVol` there: both are measured on the hours before the window, so
  nothing later leaks in.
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
model's 90-minute window. Inputs, exactly as the live engine would have had
them then:

- vol: SOL 70% and BTC 45% from config (the brief's fixed defaults, which the
  live engine uses); every other market its realized 30-day vol from hourly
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

Run on December 5, 2026, with the model as of `e793c55` (SOL 70% and BTC 45%
vol, brief jumps). 11,392 scored quotes from 1,364 windows; 676 windows left
out, all on Phoenix, all because the market was not listed yet (two of them
quiet windows that fall before a market's first day).

| | Binance spot (reference) | Phoenix mark |
|---|---|---|
| Markets | BTC, ETH, SOL | BTC, ETH, SOL, HYPE, GOLD, NVDA, SPY, QQQ |
| Releases | 62 (23 CPI, 23 jobs, 16 Fed), Dec 2024 – Nov 2026 | 32 (12 CPI, 12 jobs, 8 Fed), Dec 2025 – Nov 2026 |
| Release windows, quotes | 186 windows, 3,224 quotes | 159 windows, 2,482 quotes |
| Brier (95% interval) | 0.0266 (0.0209–0.0332) | 0.0163 (0.0106–0.0231) |
| Brier skill vs the base rate | 0.13 | 0.08 |
| Touched / expected, all quotes | 102 / 135.2 (ratio 0.75, 0.54–0.99) | 45 / 70.8 (0.64, 0.33–0.96) |
| Quotes of 1% or more | 1,074: 102 touched / 134.3 expected | 602: 43 / 70.1 |
| Quiet control, touched / expected | 41 / 11.9 of 3,224 (3.4×, 1.7–5.8) | 19 / 5.2 of 2,462 (3.7×, 0.8–7.5) |

Reliability, release windows (quoted mean → touched share, its 95%
interval, and the number of quotes):

| Quoted | Binance spot | Phoenix mark |
|---|---|---|
| 0–1% | 0.04% → 0% (0–0%), 2,150 | 0.04% → 0.11% (0–0.28%), 1,880 |
| 1–5% | 2.5% → 0.6% (0–1.5%), 327 | 2.6% → 0.5% (0–1.6%), 197 |
| 5–10% | 8.8% → 5.3% (2.2–9.2%), 245 | 8.4% → 4.0% (0.6–8.9%), 149 |
| 10–25% | 19.6% → 16.2% (11.9–21.0%), 408 | 19.5% → 12.4% (7.0–18.2%), 218 |
| 25–50% | 26.2% → 22.3% (13.7–31.4%), 94 | 25.9% → 23.7% (8.3–38.9%), 38 |

By leverage, Binance spot, longs and shorts (Phoenix's current tiers: BTC to
40x, ETH and SOL to 25x):

| Leverage | Quotes | Mean quoted | Touched (95%) |
|---|---|---|---|
| 2x–10x | 1,860 | ≤ 0.01% | 0 |
| 15x | 372 | 1.35% | 0.54% (0–1.3%) |
| 20x | 372 | 7.4% | 4.8% (2.4–7.5%) |
| 25x | 372 | 16.5% | 13.4% (10.2–17.2%) |
| 30x (BTC) | 124 | 8.8% | 5.6% (2.4–9.7%) |
| 40x (BTC) | 124 | 24.5% | 20.2% (14.5–26.6%) |

**What it says.**

- **Release odds run a little high.** On both sources the model expected
  more touches through releases than happened: about three quarters as many
  touched on Binance (interval 0.54–0.99), two thirds on Phoenix's mark. Every
  bucket from 1% up touched at or under its quote. That agrees with the 2026
  touch study (MODEL.md §7), which found the brief's jump sizes conservative
  and the jobs fit too thin in the tail.
- **Quiet odds run low.** Quiet windows touched 3.4× (Binance) and 3.7×
  (Phoenix) as often as the diffusion-only quiet model expects. A
  "N× a quiet day" multiple built on the modeled quiet odds is too large; the
  quiet model needs fat tails.
- **Releases still matter.** Binance windows touched a quoted level 3.2% of
  the time through a release and 1.3% on a quiet day with the same ladder:
  about 2.5× as often, the multiple the counts support.
- **By kind:** CPI and jobs touched 45 and 35 times on Binance against 53.8
  and 47.7 expected; the Fed 22 against 33.6, the most overstated (on
  Phoenix, 6 against 17.0).
- **By market on Phoenix:** HYPE, NVDA, SPY and QQQ have few windows and no
  touches; GOLD touched twice against 0.1 expected in its 0–1% quotes, the
  only touches in that bucket, on 16 releases.

## What this does and does not show

- **In-sample inputs.** The jump sizes were set in late 2026 with 2026
  releases in view, and ETH's jump scale (`MEASURED_EVENT_BETA`) was measured
  on 2025–26 releases. The 2026 half of the backtest is therefore partly in
  sample. SOL and BTC use the brief's fixed sizes, which were not fitted to
  these prints.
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
