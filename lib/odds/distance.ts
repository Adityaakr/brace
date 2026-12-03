/**
 * Liquidation distance: the fractional adverse move in this position's price
 * (all other prices held still) at which account equity falls to maintenance
 * margin.
 *
 * Moving the price by r changes equity by q·P·r and this position's
 * maintenance margin by m·|q|·P·r. Setting equity = maintenance margin:
 *
 *   long : d = (E − MM) / (N · (1 − m))
 *   short: d = (E − MM) / (N · (1 + m))
 *
 * with E the equity backing the position, MM the total maintenance margin it
 * backs (this position's m·N plus any others), N the mark notional. For an
 * isolated position E = C and MM = m·N, which reduces to the brief's
 *
 *   long : 1 − (1 − C/N) / (1 − m)      short: (1 + C/N) / (1 + m) − 1
 */
import type { Market, Position, Side, Tier } from "@/lib/types";

export interface MarginState {
  side: Side;
  /** Mark notional of the position, USD. */
  notional: number;
  /** Equity backing the position, USD (isolated: its collateral; cross: account equity). */
  equity: number;
  /** Maintenance rate of this position. */
  maintenanceRate: number;
  /** Maintenance margin of other positions on the same collateral, USD. */
  otherMaintenanceMargin: number;
}

/** Liquidation distance as a positive fraction; 0 when already at or past maintenance. */
export function liqDistance(s: MarginState): number {
  if (s.notional <= 0) return Infinity;
  const mm = s.otherMaintenanceMargin + s.maintenanceRate * s.notional;
  const buffer = s.equity - mm;
  if (buffer <= 0) return 0;
  const denom = s.notional * (s.side === "long" ? 1 - s.maintenanceRate : 1 + s.maintenanceRate);
  return buffer / denom;
}

/** The brief's isolated formula, in terms of C/N and m. */
export function isolatedDistance(side: Side, collateralOverNotional: number, m: number): number {
  const d = side === "long" ? 1 - (1 - collateralOverNotional) / (1 - m) : (1 + collateralOverNotional) / (1 + m) - 1;
  return Math.max(0, d);
}

export function liquidationPrice(mark: number, side: Side, distance: number): number {
  if (!Number.isFinite(distance)) return side === "long" ? 0 : Infinity;
  return side === "long" ? Math.max(0, mark * (1 - distance)) : mark * (1 + distance);
}

export function marginStateOf(p: Position): MarginState {
  return {
    side: p.side,
    notional: p.notional,
    equity: p.collateral,
    maintenanceRate: p.maintenanceRate,
    otherMaintenanceMargin: p.otherMaintenanceMargin,
  };
}

/** The tier a position of `sizeBase` falls in (tiers ascend by size). */
export function tierFor(tiers: Tier[], sizeBase: number): Tier | undefined {
  return tiers.find((t) => sizeBase <= t.maxSizeBase) ?? tiers[tiers.length - 1];
}

/** m = tier initial-margin rate × market maintenance factor. */
export function maintenanceRateFor(market: Pick<Market, "tiers" | "maintenanceFactor">, sizeBase: number): number {
  const tier = tierFor(market.tiers, sizeBase);
  if (!tier) return 0;
  return tier.initialMarginRate * market.maintenanceFactor;
}

/**
 * Equity after a price move of `move` (signed fraction of mark, positive =
 * price up) on this position alone.
 */
export function equityAfterMove(s: MarginState, move: number): number {
  const pnl = (s.side === "long" ? 1 : -1) * s.notional * move;
  return s.equity + pnl;
}

/** Maintenance margin after a price move on this position alone. */
export function maintenanceAfterMove(s: MarginState, move: number): number {
  return s.otherMaintenanceMargin + s.maintenanceRate * s.notional * (1 + move);
}
