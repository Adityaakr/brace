/**
 * Inverse questions for the Neutralize tickets: how far must the liquidation
 * level be for the event odds to fall below a target, and what does that take
 * (collateral to add, or size to cut / leverage to drop to)?
 */
import type { Position, Side } from "@/lib/types";
import { liqDistance, marginStateOf } from "./distance";
import { eventTouch, type PathModel, type Window } from "./touch";

/**
 * Smallest liquidation distance at which the window's touch probability is at
 * most `target`. Odds fall monotonically with distance and their log is
 * smooth, so a bracketed false-position search on log-odds (Illinois variant,
 * bisection when an odds value underflows) converges in ~6–10 engine calls
 * instead of ~25 for plain bisection. The returned distance always has odds
 * ≤ target, within 0.1% (relative) of it or a 1e-7 bracket.
 */
export function distanceForOdds(
  target: number,
  side: Side,
  model: PathModel,
  window: Window,
  /** Already-computed (distance, odds) points for this model, to start from a tight bracket. */
  known: ReadonlyArray<readonly [distance: number, odds: number]> = [],
): number {
  if (target >= 1) return 0;
  const logT = Math.log(target);
  const lg = (p: number) => (p > 0 ? Math.log(p) - logT : -Infinity);
  const g = (d: number) => lg(eventTouch(d, side, model, window));
  let lo = 0;
  let hi = 0.95;
  let gLo = -logT; // odds(0) = 1
  let gHi = NaN;
  for (const [d, p] of known) {
    if (p > target && d > lo && d < hi) [lo, gLo] = [d, lg(p)];
    else if (p <= target && d < hi && d > lo) [hi, gHi] = [d, lg(p)];
  }
  if (Number.isNaN(gHi)) gHi = g(hi);
  if (gHi > 0) return hi;
  let trueHi = gHi; // gHi may be halved (Illinois); stop on the real value
  let side_ = 0;
  for (let i = 0; i < 60 && hi - lo > 1e-7 && trueHi < -1e-3; i++) {
    let mid: number;
    if (Number.isFinite(gLo) && Number.isFinite(gHi)) {
      mid = (lo * gHi - hi * gLo) / (gHi - gLo);
      if (!(mid > lo && mid < hi)) mid = 0.5 * (lo + hi);
    } else {
      mid = 0.5 * (lo + hi);
    }
    const gm = g(mid);
    if (gm > 0) {
      lo = mid;
      gLo = gm;
      if (side_ === 1) gHi /= 2; // Illinois: stop the stale end dominating
      side_ = 1;
    } else {
      hi = mid;
      gHi = gm;
      trueHi = gm;
      if (side_ === -1) gLo /= 2;
      side_ = -1;
    }
  }
  return hi;
}

/** USD collateral to add so the liquidation distance reaches `targetDistance`. */
export function collateralToAdd(position: Position, targetDistance: number): number {
  const s = marginStateOf(position);
  const k = position.side === "long" ? 1 - s.maintenanceRate : 1 + s.maintenanceRate;
  const needed = targetDistance * s.notional * k + s.otherMaintenanceMargin + s.maintenanceRate * s.notional;
  return Math.max(0, needed - s.equity);
}

export interface SizeCut {
  /** Notional to keep, USD. */
  keepNotional: number;
  /** Fraction of the position to close (0..1). */
  cutFraction: number;
  /** Leverage after the cut (kept notional / equity after fees). */
  leverageAfter: number;
  /** Taker fee paid on the cut, USD. */
  fee: number;
  /** Fee to restore the cut size after the window, USD. */
  restoreFee: number;
}

/**
 * Size to keep so the liquidation distance reaches `targetDistance`, paying
 * `takerFee` (fraction) on the reduce order out of equity. Closed form for
 * the kept notional N':  E − f·(N − N') − MMo = N'·(d·k + m)  with k = 1 ∓ m.
 */
export function sizeToCut(position: Position, targetDistance: number, takerFee = 0.00035): SizeCut {
  const s = marginStateOf(position);
  const N = s.notional;
  const m = s.maintenanceRate;
  const k = position.side === "long" ? 1 - m : 1 + m;
  const current = liqDistance(s);
  if (current >= targetDistance) {
    return { keepNotional: N, cutFraction: 0, leverageAfter: N / Math.max(s.equity, 1e-9), fee: 0, restoreFee: 0 };
  }
  const keep = Math.max(0, Math.min(N, (s.equity - takerFee * N - s.otherMaintenanceMargin) / (targetDistance * k + m - takerFee)));
  const cut = N - keep;
  const fee = cut * takerFee;
  const equityAfter = s.equity - fee;
  return {
    keepNotional: keep,
    cutFraction: N > 0 ? cut / N : 0,
    leverageAfter: equityAfter > 0 ? keep / equityAfter : Infinity,
    fee,
    restoreFee: cut * takerFee,
  };
}

/** Isolated leverage whose liquidation sits `d` away (inverse of isolatedDistance). */
export function leverageForDistance(d: number, side: Side, m: number): number {
  const cOverN = side === "long" ? d * (1 - m) + m : d * (1 + m) + m;
  return 1 / cOverN;
}

/**
 * Smallest liquidation distance whose odds are at or under `target`, for any
 * odds function that falls monotonically with distance (hold-through odds:
 * common random numbers make the seeded Monte Carlo exactly monotone).
 * Bisection to `tol` in distance: ~17 evaluations from [0, 0.95].
 */
export function distanceForTarget(target: number, odds: (distance: number) => number, tol = 1e-5, hi = 0.95): number {
  if (target >= 1) return 0;
  if (odds(hi) > target) return hi;
  let lo = 0;
  while (hi - lo > tol) {
    const mid = 0.5 * (lo + hi);
    if (odds(mid) > target) lo = mid;
    else hi = mid;
  }
  return hi;
}
