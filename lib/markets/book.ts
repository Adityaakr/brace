/**
 * Walking a binary book: how many contracts a taker order gets, at what
 * average price, within a contract target and a dollar budget.
 */
import type { BookLevel } from "./types";

export interface Fill {
  contracts: number;
  premium: number;
  avgPrice: number;
  worstPrice: number;
  levels: number;
  fills: BookLevel[];
}

export interface WalkLimits {
  /** Contracts wanted. */
  contracts: number;
  /** Max premium to spend (excluding fees). */
  budget?: number;
  /** Do not pay above this price per contract. */
  maxPrice?: number;
  /** Venue minimum tick of size; Kalshi trades whole contracts. */
  wholeContracts?: boolean;
}

/** Consume asks (best first) until the target, the budget, the price cap or the book runs out. */
export function walkAsks(asks: readonly BookLevel[], limits: WalkLimits): Fill {
  const whole = limits.wholeContracts ?? true;
  let remaining = whole ? Math.ceil(limits.contracts) : limits.contracts;
  let budget = limits.budget ?? Infinity;
  let premium = 0;
  let contracts = 0;
  let worst = 0;
  let used = 0;
  const fills: BookLevel[] = [];
  for (const lvl of asks) {
    if (remaining <= 0 || budget <= 0) break;
    if (limits.maxPrice !== undefined && lvl.price > limits.maxPrice) break;
    let take = Math.min(remaining, lvl.size, budget / lvl.price);
    if (whole) take = Math.floor(take);
    if (take <= 0) break;
    const cost = take * lvl.price;
    premium += cost;
    budget -= cost;
    remaining -= take;
    contracts += take;
    worst = lvl.price;
    used++;
    fills.push({ price: lvl.price, size: take });
  }
  premium = Math.round(premium * 100) / 100;
  return { contracts, premium, avgPrice: contracts ? premium / contracts : 0, worstPrice: worst, levels: used, fills };
}

/** Total contracts offered at or below a price. */
export function depthAtOrBelow(asks: readonly BookLevel[], price: number): number {
  let n = 0;
  for (const l of asks) {
    if (l.price > price) break;
    n += l.size;
  }
  return n;
}
