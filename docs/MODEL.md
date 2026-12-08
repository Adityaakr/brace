# The liq-odds model

Brace's number: the **modeled probability that a position's liquidation level
is touched**, three ways (v2):

1. **Through the hold**: from now to the end of the next release's window,
   through every release on the way. The headline and what every badge reads.
2. **The release window**: the 90 minutes around the print, next to the same
   window on a quiet day ("the release adds").
3. **The crowd**: what prediction-market price ladders imply for the same
   liquidation price over the same hold, beside the model's.

Code: `lib/odds/`, assumptions: `config/models.ts`. Every answer carries
`modelVersion` (`MODEL_VERSION`, now 2.1.0) and its inputs.

## v2 in one table

| | v1 (Dec 1–4) | v2.1 (now) | Where |
|---|---|---|---|
| Vol | config (SOL 70%, BTC 45%) | EWMA of Phoenix mark returns: 3-day half-life, 30-day lookback; 1-minute marks for the last ~6.9 days, 15-minute before; config only when Phoenix has no data, labelled `volSource: "config"` | `lib/phoenix/vol.ts`, cached 30 min (`app/_lib/vol.ts`) |
| Diffusion | Gaussian | Student-t(4) at the same variance: a variance mixture of Brownian paths, V ~ InvGamma(2, 1), 14-node quadrature (within 0.7% of 512 nodes) | `lib/odds/tails.ts` |
| Release jump | the brief's (SOL 1.8%, BTC 1.2%) | fitted per market and kind on 2026's releases (close-to-close), ×1.3 for touches, floor ½ the brief's | `jumpFor`, `TOUCH_JUMP_FACTOR` |
| Horizon | the 90-minute window | the hold: now → end of the target's window, a jump at each release on the way | `lib/odds/hold.ts` |
| Method | closed form + Simpson | window: same, mixed over V; hold: seeded Monte Carlo, 20,000 paths, exact Brownian-bridge steps per leg, common random numbers (monotone in distance, so solvers bisect on it) | `holdThroughTouch` |
| Crowd | none | one implied touch vol fitted to the ladder's strikes with the model's own barrier formula, evaluated at the liq price over the hold; hidden under $10k volume or with no strike within 2× of the liq distance; `disagreement` above 2× | `lib/crowd/implied.ts` |

**Backtest** (`docs/BACKTEST.md`). The December 5, 2026 run compared the
model versions on BTC, ETH and SOL: 62 releases on Binance spot, 32 on
Phoenix marks, touches against expected, 95% intervals by release:

| | v1 | v2.0 | v2.1 |
|---|---|---|---|
| Binance, release windows | 102 / 135.2 (0.75) | 102 / 68.5 (1.49) | 102 / 92.2 (**1.11**, 0.80–1.45) |
| Phoenix, release windows | 45 / 70.8 (0.64) | 45 / 35.3 (1.27) | 45 / 49.3 (**0.91**, 0.49–1.39) |
| Binance, 20x | 7.4% quoted | 2.9% | 4.6% (4.8% touched) |

Quiet windows still run hot (41 touched against 18 expected on Binance at
config vol): the backtest quotes SOL and BTC at config vol, which 2024–26
exceeded. Live quotes use the EWMA of Phoenix's own marks (SOL ~135% on
Dec 5, 2026), not config.

The December 8, 2026 run widened it to every CPI, jobs and Fed release since
January 2023 on 39 markets' Binance spot and 14 on Phoenix's mark, plus PCE,
GDP and PPI. v2.1 on CPI, jobs and Fed: 489 touches against 387 expected on
Binance (1.26, 0.96–1.62), 49 against 57.0 on Phoenix (0.86, 0.47–1.32);
1.68 (1.09–2.37) on the 61 releases before December 2024 that no fit saw;
Fed windows 3.10, with their quiet controls at the same clock 3.06, so the
Fed miss is the hour's volatility rather than the jump; quiet windows 2.02.

**Hold-through, worked.** A 10x SOL long (liquidation 8.16% away) held 4.3
days into the Fed: at 70% vol the Gaussian closed form gives 26%
(2(1 − Φ(ln(1/(1 − D)) / (σ√T)))), the t(4) hold about 20%, and at Dec 5's
live vol (135%) about 48%. The 90-minute window alone is 0.27%. The window
is the release's share; the hold is what a trader holding the position faces.

## 1. Liquidation distance

Phoenix liquidates when effective collateral falls to maintenance margin
(docs/PHOENIX.md). Moving this position's price by a fraction `r`, all other
prices held:

```
long : d = (E − MM) / (N (1 − m))        short: d = (E − MM) / (N (1 + m))
```

`E` equity backing the position (isolated: its subaccount; cross: the whole
cross account), `MM` total maintenance margin on that equity, `N` mark notional,
`m` this position's maintenance rate (tier IM rate × 0.5). Isolated reduces to
the brief's `1 − (1 − C/N)/(1 − m)`. Cross positions are labelled "moving
alone, other positions held at mark": a correlated move in the rest of the
book would bring liquidation closer.

SOL 20x isolated: `m = 2%`, `d = 3.06%`. Matches Phoenix's own liquidation
estimate on live wallets to within 0.2%.

## 2. Price path

Log mark price `X_t` (minutes): driftless lognormal diffusion at the asset's
annual vol `σ` (365-day, 24/7 year), plus one jump `J` at the release, 30
minutes into the window. `J` is Gaussian, or a two-component Gaussian mixture
for the shock scenario (85% ordinary print, 15% a print 2.5× the size).

## 3. Touch, not finish

Liquidation happens on the path, so Brace prices `P(min_t X_t ≤ ln(1 − d))`
for a long (reflected for a short).

**Quiet window** (closed form, first passage of Brownian motion with drift
`μ = −σ²/2`):

```
P = Φ((B − μT)/(σ√T)) + e^{2μB/σ²} Φ((B + μT)/(σ√T)),   B = ln(1 − d)
```

**Event window** (exact decomposition, continuous monitoring):

```
P = P(touch before release)
  + ∫_{x>B} f(x) · [ P(x + J ≤ B) + ∫_{y>B} φ_J(y − x) · P(touch after release | y) dy ] dx
```

`f` is the density of paths still alive at the release (method of images with
drift). Both integrals use composite Simpson on supports sized to the jump and
diffusion scales, so the narrower scale sets the step: FX (tiny diffusion, big
print) and meme coins (big diffusion, small print) are equally accurate.
Absolute error < 1e-5 against a 16× finer grid over 500 cases; agrees with a
seeded Brownian-bridge Monte Carlo within 3 standard errors (`lib/odds/odds.test.ts`).

Why not double the finish probability? Inside an event window the jump
dominates and touch ≈ 1.3–1.6 × finish, not 2× (tested); doubling would
overstate the odds by a quarter to a half.

## 4. Acceptance case (brief)

| | Brief | Brace |
|---|---|---|
| SOL long, C/N = 1/20, m = 2%: distance | 3.06% | 3.061% |
| liq odds, 90 min with the print (70% vol, 1.8% jump) | ~9.4% | 9.69% |
| same window, quiet | ~0.06% | 0.070% |
| 15x / 10x through the print | — | 1.36% / 0.002% |
| full day, quiet / with print | 40% / 43% | 40.2% / 43.9% |

An independent 400,000-path simulation (validation report) gave 9.64% and
0.068%.

## 5. Inputs and where they come from

| Input | Value | Source |
|---|---|---|
| Every market's vol (v2) | live EWMA | Phoenix 1-minute and 15-minute marks, 3-day half-life (`lib/phoenix/vol.ts`); `inputs.vol` names the estimator, `inputs.volSource` says `realized` or `config` |
| SOL, BTC vol (fallback) | 70%, 45% | brief defaults (realized 30d on 2026-12-03: 76%, 63%) |
| Other markets' vol | realized 30d | Phoenix hourly mark candles, `scripts/realized-vols.mjs` |
| Jump SD (v2.1) | fitted × 1.3, floor ½ the brief's | `jumpFor` in `config/models.ts`; `inputs.jumpSource` says fitted, scaled, floor or prior |
| Jump SD, jobs and CPI (prior) | BTC 1.2%, SOL 1.8% | brief; scaled to other assets by relative vol |
| Jump SD, Fed | ~0.9× CPI | statement at 2:00, press conference at 2:30, both in the window |
| Window | 90 min, release 30 min in | brief |

Every odds figure carries its inputs (`LiqOdds.inputs`), shown in the UI and
the API.

## 6. Inverse questions (Neutralize tickets)

`lib/odds/solve.ts`: the distance at which odds equal a target (bisection,
odds are monotone in distance), the collateral to add to reach it, and the
size to cut (closed form, net of taker fees). The API's `safeLeverage` is the
highest leverage whose odds stay under 1% and 5% through the event.

## 7. Calibration against Phoenix's own history

`scripts/calibrate-jumps.mjs` reads Phoenix 1-minute mark candles for the
model's 90-minute window around every 2026 jobs report (11), CPI print (11)
and Fed decision (7), and the same clock window on the 5 prior non-release
days. Release dates come from the BLS calendar and Kalshi; every one shows a
volatility spike in the release minute on Phoenix (1.8–14× a normal minute),
so the dates are right. Results: `docs/calibration/`.

**Vol inputs hold.** Quiet 90-minute windows imply ~61% annual vol for SOL
(model: 70%) and ~43% for BTC (model: 45%).

**Release jumps, fitted as one Gaussian** (`sqrt(E[r²_event] − E[r²_quiet])`):

| | Jobs | CPI | Fed | Brief |
|---|---|---|---|---|
| SOL | 0.66% | 1.35% | 0.48% | 1.8% |
| BTC | 0.76% | 0.83% | 0.43% | 1.2% |
| ETH | 1.24% | 1.68% | 0.63% | (scaled from BTC) |

Plugged in, the jobs fit would cut SOL 20x through a jobs report from 9.7%
to 0.5%, and the CPI fit to 5.4%. Counting windows where the mark actually
touched a given distance (each window counted once as a long, once as a
short):

| SOL, distance | Jobs + CPI windows | Quiet windows |
|---|---|---|
| 2.00% | 8 / 44 (18%) | 10 / 212 (4.7%) |
| 3.06% (20x) | 2 / 44 (4.5%; 95% CI ≈ 0.6–15%) | 1 / 212 (0.5%) |
| 5.00% | 0 / 44 | 0 / 212 |

Expected touches of 3.06% in those 44 tries: **4.3 with the brief's 1.8%
jump** (P(≤ 2) ≈ 0.2) and **1.3 with the fitted jumps** (0.12 from jobs,
where 1 happened, p ≈ 0.11; 1.2 from CPI, where 1 happened). Both are
consistent with the data. The brief's sizes look somewhat conservative, and
the jobs fit looks too thin in the tail (release moves are fat-tailed: most
prints are small, the few large ones are what liquidate). Eleven releases per
kind cannot settle it, so Brace keeps the brief's sizes, which the
acceptance case is written against, and shows the shock scenario (15% of
prints at 2.5×) as the explicit fat-tail view. Switching to fitted sizes is a
one-line change in `config/models.ts` (`EVENT_JUMP`, `JUMP_BETA`).

Quiet windows also run hotter than the model's diffusion (1/212 at 3.06% vs
0.07% modeled), so the "N× a quiet day" multiple is, if anything, high. With
11 releases per kind the evidence is thin either way; the public receipts
(`/calibration`) will add one data point per release.

### SOL relative to BTC (JUMP_BETA.SOL = 1.5)

Two measurements, Dec 3 2026. brace-data's (lib/reactions, on the
`fm/brace-data` branch): Binance spot 1-minute klines, largest move in the
hour after each release, Jan 2025 – Nov 2026. Brace-core's: Phoenix mark,
90-minute window, 2026 only. SOL ÷ BTC, median of per-release ratios on
Binance, mean window excursion on Phoenix:

| | Jobs | CPI | Fed | PPI | PCE |
|---|---|---|---|---|---|
| Binance, 2025 (n 8–11) | 1.57 | 2.30 | 1.85 | 1.52 | 2.18 |
| Binance, 2026 (n 7–12) | 1.27 | 1.66 | 1.39 | 1.53 | 1.43 |
| Binance, pooled (median of medians, the "≈2×") | 1.67 | 2.04 | 2.18 | 1.78 | 2.60 |
| **Phoenix mark, 2026** (n 7–11) | **1.37** | **1.49** | **1.43** | — | — |
| Quiet windows, Phoenix 2026 | 1.53 | | | | |

The ≈2× comes from 2025, when SOL swung harder against BTC. In 2026, on
both venues, SOL moves about 1.3–1.7× BTC on a print, and its 30-day
realized vol is 1.2× BTC's. Liquidations happen on Phoenix's mark in the
current regime, so Brace keeps the brief's 1.5× (SOL jump 1.8% on jobs and
CPI). Revisit as 2027 prints arrive; `MEASURED_SOL_BETA` on brace-data's
branch is the one-line switch.

## 8. Known limits

- One price moves at a time; cross books with correlated positions are
  riskier than shown (labelled).
- Funding and the liquidation fee are ignored over 90 minutes.
- Gaussian jumps understate fat-tail prints; the Student-t diffusion and the
  shock scenario are the fat-tail views.
- The hold assumes the position is held untouched to the end of the window:
  no added margin, no funding, no partial closes.
- The crowd's number is a fit, not a quote: one implied vol per ladder, so a
  ladder whose skew differs from the model's barrier shape reads less exactly
  far from its strikes (hence the 2× rule).
- Phoenix mark is a median of oracle, book and external venues, which damps
  wicks: odds are for the mark, which is what liquidates.
- The receipts and the public calibration record (`/calibration`) are how the
  number is checked.
