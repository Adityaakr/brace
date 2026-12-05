# Backtest: liq odds on two years of past releases

The live record (`/calibration`, [RECEIPTS.md](RECEIPTS.md)) scores quotes
Brace froze before real releases. It started in December 2026, so it is thin:
one settled release is one draw, because every position in a release moves
with the same print. This backtest asks the same question of the same engine
over two years of past releases, so the accuracy claim rests on more than one
event. It is labelled as a backtest everywhere and is never added to the live
counts.

`pnpm backtest` (`scripts/backtest.mts`) writes:

- `docs/calibration/backtest.json`: the scores the app reads (`app/_lib/backtest.ts`);
- `docs/calibration/backtest-quotes.csv`: every scored quote, one row each;
- `docs/calibration/backtest-excluded.txt`: every window left out, and why.

`pnpm backtest --offline` rescores from the local cache (`.data/backtest-cache`)
with no network.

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

**The outcome.** A quote is touched if the 1-minute low (longs) or high
(shorts) between T−30 and T+60 reaches its level. Windows with under 90% of
their minutes, or a market listed on Phoenix less than 14 days before the
window, are left out and listed in `backtest-excluded.txt`.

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
| Phoenix mark (`perp-api.phoenix.trade/v1/candles/{symbol}?timeframe=1m`) | The price Phoenix liquidates on. BTC, ETH, SOL, HYPE, SPY, QQQ, NVDA, GOLD. | From each market's listing, so shorter than two years |
| Binance spot (`data-api.binance.vision/api/v3/klines`, 1m) | A public reference market for BTC, ETH and SOL with the full two years | Dec 2024 – Nov 2026 |

The two are scored apart and never pooled. Phoenix's mark is what liquidates,
but its history starts at each listing. Binance spot covers every release but
is not the mark: its 1-minute wicks are a little wider than an index-based
mark, so it touches slightly more often than Phoenix would have.

## Results

RESULTS_PLACEHOLDER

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
