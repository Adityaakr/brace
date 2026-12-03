# The liq-odds model

Brace's number: the **modeled probability that a position's liquidation level
is touched** during a 90-minute window around a scheduled release, next to the
same window on a quiet day. Code: `lib/odds/`, assumptions: `config/models.ts`.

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
| SOL, BTC vol | 70%, 45% | brief defaults (realized 30d on 2026-12-03: 76%, 63%) |
| Other markets' vol | realized 30d | Phoenix hourly mark candles, `scripts/realized-vols.mjs` |
| Jump SD, jobs and CPI | BTC 1.2%, SOL 1.8% | brief; scaled to other assets by relative vol |
| Jump SD, Fed | ~0.9× CPI | statement at 2:00, press conference at 2:30, both in the window |
| Window | 90 min, release 30 min in | brief |

Every odds figure carries its inputs (`LiqOdds.inputs`), shown in the UI and
the API.

## 6. Inverse questions (Neutralize tickets)

`lib/odds/solve.ts`: the distance at which odds equal a target (bisection,
odds are monotone in distance), the collateral to add to reach it, and the
size to cut (closed form, net of taker fees). The API's `safeLeverage` is the
highest leverage whose odds stay under 1% and 5% through the event.

## 7. Known limits

- One price moves at a time; cross books with correlated positions are
  riskier than shown (labelled).
- Funding and the liquidation fee are ignored over 90 minutes.
- Gaussian jumps understate fat-tail prints; the shock scenario is the
  explicit fat-tail view.
- Phoenix mark is a median of oracle, book and external venues, which damps
  wicks: odds are for the mark, which is what liquidates.
- The receipts and the public calibration record (`/calibration`) are how the
  number is checked.
