import type { BookLevel, FillEstimate, Orderbook } from "./types";

/**
 * Walk one side of the book for a market order of `size` base units, never
 * crossing `limitPrice`. Pure and allocation-free: one pass over the levels.
 *
 * A buy consumes asks (ascending); a sell consumes bids (descending). Phoenix
 * returns both sides best-first, so no sort is needed.
 */
export function walkBook(
  book: Pick<Orderbook, "bids" | "asks" | "mid">,
  side: "buy" | "sell",
  size: number,
  slippageBps: number,
): FillEstimate {
  const levels: BookLevel[] = side === "buy" ? book.asks : book.bids;
  const best = levels.length ? levels[0][0] : NaN;
  const ref = book.mid ?? best;
  const cap = slippageBps / 10_000;
  const limitPrice = side === "buy" ? ref * (1 + cap) : ref * (1 - cap);

  let remaining = size;
  let cost = 0;
  let worst = NaN;
  for (let i = 0; i < levels.length && remaining > 1e-12; i++) {
    const [price, qty] = levels[i];
    if (side === "buy" ? price > limitPrice : price < limitPrice) break;
    const take = qty < remaining ? qty : remaining;
    cost += take * price;
    remaining -= take;
    worst = price;
  }
  const filled = size - remaining;
  const avgPrice = filled > 0 ? cost / filled : NaN;
  const impact =
    filled > 0 && ref > 0
      ? Math.max(0, side === "buy" ? avgPrice / ref - 1 : 1 - avgPrice / ref)
      : 0;
  return {
    filled,
    requested: size,
    avgPrice,
    worstPrice: worst,
    limitPrice,
    impact,
    complete: remaining <= size * 1e-9,
  };
}

/**
 * Smallest slippage cap (bps, rounded up to `step`) that fills `size` fully,
 * or null when the visible book cannot fill it inside `maxBps`.
 */
export function minSlippageToFill(
  book: Pick<Orderbook, "bids" | "asks" | "mid">,
  side: "buy" | "sell",
  size: number,
  maxBps = 500,
  step = 5,
): number | null {
  const levels = side === "buy" ? book.asks : book.bids;
  const ref = book.mid ?? (levels.length ? levels[0][0] : NaN);
  if (!(ref > 0)) return null;
  let remaining = size;
  for (const [price, qty] of levels) {
    remaining -= qty;
    if (remaining <= 1e-12) {
      const bps = (side === "buy" ? price / ref - 1 : 1 - price / ref) * 10_000;
      const rounded = Math.max(step, Math.ceil(bps / step - 1e-9) * step);
      return rounded <= maxBps ? rounded : null;
    }
  }
  return null;
}
