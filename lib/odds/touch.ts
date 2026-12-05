/**
 * Touch probabilities for a log-price path: Brownian diffusion plus an
 * optional one-off jump at a known time (the release).
 *
 * Everything is in log-price space relative to the current mark (x0 = 0):
 *  - a long liquidates when log(P/P0) <= ln(1 - d)  (down-barrier)
 *  - a short liquidates when log(P/P0) >= ln(1 + d) (up-barrier); we reflect
 *    the path (x -> -x) so every case is a down-barrier problem.
 *
 * Quiet window: closed-form first-passage probability of Brownian motion
 * with drift. Event window: exact decomposition
 *
 *   P = P(touch before release)
 *     + ∫ f_survive(x) · E_J[ 1{x+J <= B} + 1{x+J > B} · P(touch after | x+J) ] dx
 *
 * where f_survive is the method-of-images density of paths that have not yet
 * touched, and both integrals (pre-release position, post-release landing
 * point) use composite Simpson on supports sized to the relevant scales. This is
 * continuous monitoring, i.e. the limit the Monte Carlo with Brownian-bridge
 * correction converges to, at ~10^4 times less CPU.
 */
import { normCdf } from "./normal";
import { mixVariance } from "./tails";

/**
 * Student-t degrees of freedom for the window's diffusion (lib/odds/tails):
 * fat tails at the same variance. The 2026 backtest's quiet windows touched a
 * 20x SOL level 3 times in 280 tries where a Gaussian path expects 0.2; at 4
 * degrees of freedom it expects about 2 (docs/MODEL.md, "Fat tails").
 * `tailDf: 0` on a PathModel (or quietTouch's last argument) selects the
 * Gaussian path, which the oracle tests and the brief's acceptance case use.
 */
export const TAIL_DF = 4;
/** Variance-mixture nodes per mixed touch (accuracy vs cost: lib/odds/odds.bench.ts). */
export const TAIL_NODES = 14;

export const MINUTES_PER_YEAR = 365 * 24 * 60;

/** One Gaussian component of the release jump, in log-return units. */
export interface JumpComponent {
  weight: number;
  mean: number;
  sd: number;
}

export interface PathModel {
  /** Annual volatility (fraction). */
  annualVol: number;
  /** Release jump as a Gaussian mixture; empty or all-zero sd = no jump. */
  jump: JumpComponent[];
  /**
   * Student-t degrees of freedom for the diffusion (same variance); default
   * TAIL_DF. 0 or anything ≤ 2 = Gaussian diffusion.
   */
  tailDf?: number;
}

/** The tail setting a model asks for: a Student-t df above 2, or 0 for Gaussian. */
export function tailOf(df: number | undefined): number {
  const d = df ?? TAIL_DF;
  return d > 2 ? d : 0;
}

export interface Window {
  /** Total window length, minutes. */
  minutes: number;
  /** Minutes from window start to the release (jump time). */
  releaseAt: number;
}

/**
 * P(min over [0,t] of X <= B) for X_t = μ t + σ W_t, X_0 = 0, B < 0.
 * Returns 1 when B >= 0 (already through the barrier).
 */
export function touchDown(B: number, mu: number, sigma: number, t: number): number {
  if (B >= 0) return 1;
  if (t <= 0 || sigma <= 0) return mu * t <= B ? 1 : 0;
  const s = sigma * Math.sqrt(t);
  const a = normCdf((B - mu * t) / s);
  const e = (2 * mu * B) / (sigma * sigma);
  // exp(e) * Φ(...) can overflow/underflow separately; combine in log space when large.
  const c = normCdf((B + mu * t) / s);
  const b = c === 0 ? 0 : Math.exp(e + Math.log(c));
  const p = a + b;
  return p > 1 ? 1 : p;
}

/** Normalised drift and per-minute vol for a side. */
function driftAndVol(annualVol: number, side: "long" | "short") {
  const sigma = annualVol / Math.sqrt(MINUTES_PER_YEAR); // per sqrt(minute)
  // Log-price drift of a driftless (martingale) price is -σ²/2; reflecting for
  // a short flips its sign.
  const mu = side === "long" ? -0.5 * sigma * sigma : 0.5 * sigma * sigma;
  return { sigma, mu };
}

/** Log-barrier for a fractional adverse distance d, in reflected (down) coordinates. */
export function logBarrier(distance: number, side: "long" | "short"): number {
  if (distance <= 0) return 0;
  if (side === "long") return distance >= 1 ? -Infinity : Math.log(1 - distance);
  return -Math.log(1 + distance);
}

/** Probability of touching the liquidation level in a window with no release. */
export function quietTouch(distance: number, side: "long" | "short", annualVol: number, minutes: number, tailDf?: number): number {
  const B = logBarrier(distance, side);
  if (B === -Infinity) return 0;
  const df = tailOf(tailDf);
  if (df) {
    const p = mixVariance(df, (v) => {
      const { sigma, mu } = driftAndVol(annualVol * Math.sqrt(v), side);
      return touchDown(B, mu, sigma, minutes);
    }, 32);
    return p > 1 ? 1 : p;
  }
  const { sigma, mu } = driftAndVol(annualVol, side);
  return touchDown(B, mu, sigma, minutes);
}

export interface EventTouchOptions {
  /** Simpson intervals for the pre-release position integral (default 96, even). */
  intervals?: number;
  /** Simpson intervals for the post-jump integral (default 32, even). */
  jumpIntervals?: number;
  /** Variance-mixture nodes when the diffusion is Student-t (default TAIL_NODES). */
  tailNodes?: number;
}

/**
 * Probability of touching the liquidation level in a window that contains a
 * release jump. Gaussian diffusion: exact up to quadrature error (~1e-6
 * absolute at defaults). Student-t diffusion (the default): the same integral
 * under each of TAIL_NODES variance multipliers, on a coarse 32×12 grid
 * (each node's quadrature error averages out across the mixture).
 */
export function eventTouch(
  distance: number,
  side: "long" | "short",
  model: PathModel,
  window: Window,
  opts: EventTouchOptions = {},
): number {
  const df = tailOf(model.tailDf);
  if (df) {
    const inner: EventTouchOptions = { intervals: opts.intervals ?? 32, jumpIntervals: opts.jumpIntervals ?? 12 };
    const gauss: PathModel = { annualVol: model.annualVol, jump: model.jump, tailDf: 0 };
    const p = mixVariance(
      df,
      (v) => eventTouch(distance, side, { ...gauss, annualVol: model.annualVol * Math.sqrt(v) }, window, inner),
      opts.tailNodes ?? TAIL_NODES,
    );
    return p < 0 ? 0 : p > 1 ? 1 : p;
  }
  const B = logBarrier(distance, side);
  if (B === 0) return 1;
  if (B === -Infinity) return 0;
  const { sigma, mu } = driftAndVol(model.annualVol, side);
  const jump = model.jump.filter((c) => c.weight > 0 && c.sd > 0);
  if (jump.length === 0) return touchDown(B, mu, sigma, window.minutes);

  const t1 = Math.max(0, Math.min(window.releaseAt, window.minutes));
  const t2 = window.minutes - t1;
  // Reflecting a short also flips the sign of the jump mean.
  const sign = side === "long" ? 1 : -1;

  const n = Math.max(2, (opts.intervals ?? 96) & ~1);
  const m = Math.max(2, (opts.jumpIntervals ?? 32) & ~1);
  const s2 = sigma * Math.sqrt(Math.max(t2, 1e-9));

  /**
   * E_J[ touch | position x just before the release ]
   *   = P(x + J <= B) + ∫_{y>B} φ_J(y − x) · P(touch in t2 from y) dy.
   * The integrand lives where both the jump density (scale sd) and the
   * post-release touch probability (scale s2, decaying from y = B) are
   * non-negligible, so integrate over the intersection of the two supports;
   * the narrower scale sets the step, which keeps FX (tiny s2) and meme coins
   * (tiny jump relative to diffusion) equally accurate.
   */
  const afterJump = (x: number): number => {
    let acc = 0;
    for (const c of jump) {
      const centre = x + sign * c.mean;
      const pThrough = normCdf((B - centre) / c.sd);
      let tail = 0;
      if (t2 > 0) {
        const lo = Math.max(B, centre - 9 * c.sd);
        const hi = Math.min(B + 9 * s2, centre + 9 * c.sd);
        if (hi > lo) {
          const h = (hi - lo) / m;
          const inv = 1 / c.sd;
          let sum = 0;
          for (let i = 0; i <= m; i++) {
            const y = lo + i * h;
            const z = (y - centre) * inv;
            const coef = i === 0 || i === m ? 1 : i % 2 === 1 ? 4 : 2;
            sum += coef * Math.exp(-0.5 * z * z) * touchDown(B - y, mu, sigma, t2);
          }
          tail = ((sum * h) / 3) * 0.3989422804014327 * inv;
        }
      }
      acc += c.weight * (pThrough + tail);
    }
    return acc;
  };

  if (t1 === 0) return afterJump(0);

  const s1 = sigma * Math.sqrt(t1);
  const pre = touchDown(B, mu, sigma, t1);
  // Survival density at t1 (method of images with drift), x > B.
  const img = Math.exp((2 * mu * B) / (sigma * sigma));
  const inv = 1 / s1;
  const dens = (x: number): number => {
    const z1 = (x - mu * t1) * inv;
    const z2 = (x - 2 * B - mu * t1) * inv;
    const v = 0.3989422804014327 * inv * (Math.exp(-0.5 * z1 * z1) - img * Math.exp(-0.5 * z2 * z2));
    return v > 0 ? v : 0;
  };

  // Integrate x over (B, mean + 9 sd]; below mean - 9 sd the mass is negligible.
  const lo = Math.max(B, mu * t1 - 9 * s1);
  const hi = mu * t1 + 9 * s1;
  if (hi <= lo) return pre;
  const h = (hi - lo) / n;
  let sum = 0;
  for (let i = 0; i <= n; i++) {
    const x = lo + i * h;
    const coef = i === 0 || i === n ? 1 : i % 2 === 1 ? 4 : 2;
    const d = dens(x);
    if (d > 0) sum += coef * d * afterJump(x);
  }
  const p = pre + (sum * h) / 3;
  return p < 0 ? 0 : p > 1 ? 1 : p;
}
