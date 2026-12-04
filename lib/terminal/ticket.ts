/**
 * Order ticket math, pure: lot rounding, margin, fees, and the position the
 * order would leave (merged with any cross position already open on the
 * market), from which the liquidation price and event odds follow.
 */
import { maintenanceRateFor, tierFor } from "@/lib/odds/distance";
import type { Position, Side } from "@/lib/types";
import type { MarketSpec } from "./account";

export type MarginMode = "cross" | "isolated";

export interface TicketInput {
  side: Side;
  mode: MarginMode;
  leverage: number;
  orderType: "market" | "limit";
  /** Limit price; ignored for market orders. */
  price: number | null;
  mark: number;
  /** Base units, before lot rounding. */
  size: number;
  reduceOnly?: boolean;
  postOnly?: boolean;
}

export interface TicketAccount {
  equity: number;
  available: number;
  maintenanceMargin: number;
  /** Open cross position on this market, if any. */
  existing: { side: Side; size: number; maintenanceRate: number } | null;
}

export interface TicketPreview {
  size: number;
  entry: number;
  notional: number;
  margin: number;
  fee: number;
  feeRate: number;
  maintenanceRate: number;
  /** Highest leverage Phoenix allows at this size. */
  maxLeverage: number;
  /** The position after the fill (null when the order flattens it). */
  position: Position | null;
  /** Fractional adverse move to liquidation from entry; null when flat. */
  distance: number | null;
  liq: number | null;
  errors: string[];
  warnings: string[];
}

/** Smallest size step on Phoenix for this market, base units. */
export function lotStep(spec: Pick<MarketSpec, "baseLotsDecimals">): number {
  return 10 ** -spec.baseLotsDecimals;
}

export function roundLots(size: number, spec: Pick<MarketSpec, "baseLotsDecimals">): number {
  const step = lotStep(spec);
  if (!(size > 0)) return 0;
  const n = Math.floor(size / step + 1e-9);
  return Number((n * step).toFixed(Math.max(0, spec.baseLotsDecimals)));
}

function liqFrom(side: Side, entry: number, notional: number, collateral: number, mm: number, otherMm: number): { distance: number; liq: number } {
  const buffer = collateral - otherMm - mm * notional;
  if (buffer <= 0) return { distance: 0, liq: entry };
  const d = buffer / (notional * (side === "long" ? 1 - mm : 1 + mm));
  const liq = side === "long" ? Math.max(0, entry * (1 - d)) : entry * (1 + d);
  return { distance: d, liq };
}

export function previewTicket(input: TicketInput, spec: MarketSpec, acct: TicketAccount | null, symbol: string): TicketPreview {
  const errors: string[] = [];
  const warnings: string[] = [];
  const entry = input.orderType === "limit" && input.price && input.price > 0 ? input.price : input.mark;
  const size = roundLots(input.size, spec);
  const notional = size * entry;
  const lev = Math.max(1, input.leverage);
  const tier = tierFor(spec.tiers, size);
  const maxLeverage = tier?.maxLeverage ?? spec.maxLeverage;
  const crosses = input.orderType === "market" || !input.postOnly;
  const feeRate = crosses ? spec.takerFee : spec.makerFee;
  const fee = notional * feeRate;
  const margin = input.reduceOnly ? 0 : notional / lev;
  const mm = maintenanceRateFor(spec, size) || 0.5 / Math.max(1, spec.maxLeverage);

  if (input.size > 0 && size === 0) errors.push(`Minimum size is ${lotStep(spec)} ${symbol}.`);
  if (input.orderType === "limit" && !(input.price && input.price > 0)) errors.push("Enter a limit price.");
  if (lev > maxLeverage + 1e-9) errors.push(`Phoenix allows up to ${maxLeverage}x at this size.`);
  if (input.mode === "isolated" && input.reduceOnly) errors.push("Reduce-only applies to cross positions; close isolated positions from Positions.");

  let position: Position | null = null;
  let distance: number | null = null;
  let liq: number | null = null;

  if (size > 0) {
    if (input.mode === "isolated" || !acct) {
      const collateral = Math.max(0, margin - (input.mode === "isolated" ? 0 : fee));
      const g = liqFrom(input.side, entry, notional, collateral, mm, 0);
      distance = g.distance;
      liq = g.liq;
      position = mkPosition(symbol, input.side, size, entry, collateral, mm, 0, input.mode);
    } else {
      const signed = (input.side === "long" ? 1 : -1) * size;
      const ex = acct.existing;
      const exSigned = ex ? (ex.side === "long" ? 1 : -1) * ex.size : 0;
      if (input.reduceOnly) {
        if (!ex) errors.push(`No ${symbol} position to reduce.`);
        else if (Math.sign(signed) === Math.sign(exSigned)) errors.push(`Reduce-only must ${ex.side === "long" ? "sell" : "buy"}.`);
        else if (size > ex.size + 1e-12) warnings.push(`Reduce-only caps at your ${ex.size} ${symbol} position.`);
      }
      const net = input.reduceOnly && ex ? exSigned + Math.sign(signed) * Math.min(size, ex.size) : exSigned + signed;
      const exMm = ex ? ex.size * input.mark * ex.maintenanceRate : 0;
      const otherMm = Math.max(0, acct.maintenanceMargin - exMm);
      const collateral = Math.max(0, acct.equity - fee);
      if (Math.abs(net) > 1e-12) {
        const side: Side = net > 0 ? "long" : "short";
        const netSize = Math.abs(net);
        const netMm = maintenanceRateFor(spec, netSize) || mm;
        const g = liqFrom(side, entry, netSize * entry, collateral, netMm, otherMm);
        distance = g.distance;
        liq = g.liq;
        position = mkPosition(symbol, side, netSize, entry, collateral, netMm, otherMm, "cross");
      }
      const opens = !input.reduceOnly && (!ex || Math.sign(signed) === Math.sign(exSigned) || size > (ex?.size ?? 0));
      if (opens && margin > acct.available + 1e-6) errors.push(`Needs ${margin.toFixed(2)} USDC of margin; ${acct.available.toFixed(2)} available.`);
    }
  }

  if (input.orderType === "limit" && input.price && input.mark > 0) {
    const off = Math.abs(input.price / input.mark - 1);
    if (off > 0.5) errors.push("Limit price is more than 50% from the mark.");
    else if (off > 0.1) warnings.push(`Limit price is ${(off * 100).toFixed(0)}% from the mark.`);
    const crossesBook = input.side === "long" ? input.price > input.mark * 1.0005 : input.price < input.mark * 0.9995;
    if (input.postOnly && crossesBook) errors.push("Post-only would cross the book at this price.");
  }
  if (distance !== null && distance < 0.003 && size > 0) warnings.push("Liquidation is within 0.3% of entry.");

  return { size, entry, notional, margin, fee, feeRate, maintenanceRate: mm, maxLeverage, position, distance, liq, errors, warnings };
}

function mkPosition(symbol: string, side: Side, size: number, entry: number, collateral: number, mm: number, otherMm: number, mode: MarginMode): Position {
  const notional = size * entry;
  return {
    id: `preview:${symbol}`,
    symbol,
    side,
    size,
    entryPrice: entry,
    markPrice: entry,
    notional,
    marginMode: mode,
    subaccountIndex: mode === "cross" ? 0 : -1,
    collateral,
    unrealizedPnl: 0,
    maintenanceRate: mm,
    otherMaintenanceMargin: otherMm,
    phoenixLiquidationPrice: null,
    leverage: collateral > 0 ? notional / collateral : Infinity,
  };
}

/** TP/SL sanity for a position side and entry. */
export function triggerErrors(side: Side, entry: number, tp: number | null, sl: number | null, liq: number | null): string[] {
  const out: string[] = [];
  if (tp !== null && tp > 0 && (side === "long" ? tp <= entry : tp >= entry)) out.push(`Take profit must be ${side === "long" ? "above" : "below"} ${entry.toPrecision(6)}.`);
  if (sl !== null && sl > 0) {
    if (side === "long" ? sl >= entry : sl <= entry) out.push(`Stop loss must be ${side === "long" ? "below" : "above"} ${entry.toPrecision(6)}.`);
    else if (liq !== null && (side === "long" ? sl <= liq : sl >= liq)) out.push("Stop loss sits past your liquidation price; it would never trigger first.");
  }
  return out;
}
