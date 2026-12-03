/**
 * Liquidation geometry and a fast touch-probability engine for tickets.
 *
 * The ticket needs liq odds *after* a play for a hypothetical position (smaller
 * notional, more collateral), for every slider tick, so this runs in the
 * browser on each input change. It is closed-form for the quiet window and a
 * small deterministic quadrature for the release window: ~4k normal-CDF
 * evaluations, well under a millisecond, no randomness, no worker needed.
 *
 * When lib/odds (the canonical engine) exposes the same signature the ticket
 * can switch to it via the `TouchOddsFn` port; this implementation is checked
 * against the brief's reference case (3.06% → ~9.4% with the print, ~0.06%
 * quiet) in liq.test.ts.
 */
import type { Side } from "@/lib/types";
import type { LiqGeometry, OddsPair } from "./types";

const MINUTES_PER_YEAR = 365 * 24 * 60;

/**
 * Generalised liquidation distance for isolated and cross margin.
 *
 *   long:  x = (E − MM) / (N · (1 − m))
 *   short: x = (E − MM) / (N · (1 + m))
 *
 * E is the collateral backing the position (isolated: subaccount equity;
 * cross: account equity), N the position notional, m its maintenance rate and
 * MM the total maintenance margin the collateral must cover (isolated: m·N;
 * cross: the account's total, with every other position held at mark). With
 * MM = m·N this is exactly the brief's formula 1 − (1 − C/N)/(1 − m).
 */
export function liqGeometry(args: {
  side: Side;
  mark: number;
  notional: number;
  collateral: number;
  maintenanceRate: number;
  /** Total maintenance margin to cover; defaults to m·N (isolated). */
  maintenanceMargin?: number;
}): LiqGeometry {
  const { side, mark, notional, collateral, maintenanceRate: m } = args;
  const mm = args.maintenanceMargin ?? m * notional;
  if (!(notional > 0)) {
    return { distance: Infinity, liquidationPrice: side === "long" ? 0 : Infinity, leverage: 0 };
  }
  const leverage = collateral > 0 ? notional / collateral : Infinity;
  const raw = (collateral - mm) / (notional * (side === "long" ? 1 - m : 1 + m));
  const distance = Math.max(0, raw);
  const liquidationPrice =
    side === "long" ? Math.max(0, mark * (1 - distance)) : mark * (1 + distance);
  return { distance, liquidationPrice, leverage };
}

export interface WindowModel {
  annualVol: number;
  jumpSd: number;
  windowMinutes: number;
  releaseOffsetMinutes: number;
}

export type TouchOddsFn = (side: Side, distance: number, model: WindowModel) => OddsPair;

/** Complementary error function, fractional error < 1.2e-7 (Numerical Recipes erfcc). */
function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? r : 2 - r;
}

/** Standard normal CDF. */
export function normCdf(x: number): number {
  return 0.5 * erfc(-x / Math.SQRT2);
}

// 20-point Gauss–Hermite nodes/weights (physicists'), for E[f(sJ)] with J ~ N(0,1):
// E[f] ≈ Σ w_i f(√2·s·x_i) / √π. Symmetric, so store the positive half.
const GH_X = [
  0.2453407083009, 0.7374737285454, 1.2340762153953, 1.7385377121166, 2.2549740020893,
  2.7888060584281, 3.3478545673832, 3.9447640401156, 4.6036824495507, 5.3874808900112,
];
const GH_W = [
  4.622436696006e-1, 2.866755053628e-1, 1.090172060200e-1, 2.481052088746e-2, 3.243773342238e-3,
  2.283386360164e-4, 7.802556478532e-6, 1.086069370769e-7, 4.399340992273e-10, 2.229393645534e-13,
];
const INV_SQRT_PI = 1 / Math.sqrt(Math.PI);

/** P(zero-drift Brownian with sd `sd` over the horizon touches a barrier `b` > 0 below). */
function touch(b: number, sd: number): number {
  if (b <= 0) return 1;
  if (sd <= 0) return 0;
  return Math.min(1, 2 * normCdf(-b / sd));
}

const QUAD_POINTS = 160; // even, for Simpson

/**
 * Probability that log-price touches the liquidation barrier within the
 * window: diffusion at `annualVol` plus one normal log-jump of sd `jumpSd`
 * at the release. Quiet = same window, no jump (closed form).
 *
 * Release window: P = P(touch before release)
 *   + ∫ f_killed(x) · E_J[ 1{x+J ≤ −b} + 1{x+J > −b} · touch(x+J+b, σ√τ₂) ] dx
 * where f_killed is the reflected (not-yet-touched) density at release.
 */
export const touchOdds: TouchOddsFn = (side, distance, model) => {
  if (!(distance > 0)) return { withEvent: 1, quiet: 1 };
  if (!Number.isFinite(distance)) return { withEvent: 0, quiet: 0 };
  // Log-barrier distance. Zero-drift Brownian is symmetric, so a short's
  // barrier at ln(1 + d) above is the same problem as a long's below.
  const b = side === "long" ? -Math.log(1 - Math.min(distance, 0.999999)) : Math.log(1 + distance);
  const sigma = model.annualVol;
  const T = model.windowMinutes / MINUTES_PER_YEAR;
  const quiet = touch(b, sigma * Math.sqrt(T));
  const s = model.jumpSd;
  if (!(s > 0)) return { withEvent: quiet, quiet };

  const t0 = Math.min(Math.max(model.releaseOffsetMinutes, 0), model.windowMinutes) / MINUTES_PER_YEAR;
  const sd1 = sigma * Math.sqrt(t0);
  const sd2 = sigma * Math.sqrt(T - t0);

  // Expected post-jump touch probability from log-level x (barrier at −b).
  const afterJump = (x: number): number => {
    let acc = 0;
    for (let i = 0; i < GH_X.length; i++) {
      const j = Math.SQRT2 * s * GH_X[i];
      acc += GH_W[i] * (touch(x + j + b, sd2) + touch(x - j + b, sd2));
    }
    return acc * INV_SQRT_PI;
  };

  if (sd1 <= 0) {
    return { withEvent: Math.min(1, afterJump(0)), quiet };
  }

  const pBefore = touch(b, sd1);
  // Integrate the killed density over x ∈ (−b, 8·sd1] with Simpson's rule.
  const lo = -b;
  const hi = 8 * sd1;
  const h = (hi - lo) / QUAD_POINTS;
  const inv = 1 / (sd1 * Math.sqrt(2 * Math.PI));
  const twoVar = 2 * sd1 * sd1;
  let sum = 0;
  for (let k = 0; k <= QUAD_POINTS; k++) {
    const x = lo + k * h;
    const dens = inv * (Math.exp((-x * x) / twoVar) - Math.exp((-(x + 2 * b) * (x + 2 * b)) / twoVar));
    if (dens <= 0) continue;
    const w = k === 0 || k === QUAD_POINTS ? 1 : k % 2 ? 4 : 2;
    sum += w * dens * afterJump(x);
  }
  const pAfter = (sum * h) / 3;
  return { withEvent: Math.min(1, Math.max(quiet, pBefore + pAfter)), quiet };
};
