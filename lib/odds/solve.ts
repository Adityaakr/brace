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
 * most `target`. Touch odds fall monotonically with distance, so bisection on
 * [0, 0.95] converges; 40 iterations gives ~1e-12 precision.
 */
export function distanceForOdds(target: number, side: Side, model: PathModel, window: Window): number {
  if (target >= 1) return 0;
  let lo = 0;
  let hi = 0.95;
  if (eventTouch(hi, side, model, window) > target) return hi;
  for (let i = 0; i < 40; i++) {
    const mid = 0.5 * (lo + hi);
    if (eventTouch(mid, side, model, window) > target) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-7) break;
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
