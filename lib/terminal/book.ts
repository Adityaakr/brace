/**
 * Order book shaping for the terminal: group levels into price buckets,
 * accumulate totals for depth bars, and pick sensible bucket sizes. Pure and
 * allocation-light (one pass per side into preallocated rows), because it
 * runs on every book frame (~2/s per market) inside one animation frame.
 */
import type { BookLevel } from "@/lib/trade/types";

export interface BookRow {
  price: number;
  size: number;
  /** Cumulative size from the best price to this row. */
  total: number;
  /** Size in USD at this row. */
  notional: number;
}

export interface ShapedBook {
  asks: BookRow[];
  bids: BookRow[];
  /** Largest cumulative total on either side (for depth-bar scaling). */
  maxTotal: number;
  spread: number | null;
  spreadPct: number | null;
  mid: number | null;
}

/**
 * Bucket sizes offered for a price: powers of ten times 1, 2, 5, starting at
 * roughly one basis point of the price.
 */
export function groupSteps(price: number, count = 5): number[] {
  if (!(price > 0)) return [0.01];
  const raw = price * 1e-4;
  const exp = Math.floor(Math.log10(raw));
  const out: number[] = [];
  const mults = [1, 2, 5];
  let i = 0;
  let e = exp;
  while (out.length < count) {
    const v = mults[i] * 10 ** e;
    if (v >= raw * 0.99) out.push(Number(v.toPrecision(6)));
    i++;
    if (i === 3) {
      i = 0;
      e++;
    }
  }
  return out;
}

/** Decimals needed to print a bucket size. */
export function stepDecimals(step: number): number {
  if (step >= 1) return 0;
  return Math.min(8, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)));
}

/**
 * Group one side into `rows` buckets of `step`, best first. Asks round up
 * (a bucket never shows a better price than it can fill), bids round down.
 */
export function groupSide(levels: readonly BookLevel[], side: "bid" | "ask", step: number, rows: number): BookRow[] {
  const out: BookRow[] = [];
  let total = 0;
  let cur: BookRow | null = null;
  const inv = 1 / step;
  for (let i = 0; i < levels.length; i++) {
    const [p, q] = levels[i];
    if (!(q > 0)) continue;
    const bucket = side === "ask" ? Math.ceil(p * inv - 1e-9) / inv : Math.floor(p * inv + 1e-9) / inv;
    if (!cur || Math.abs(cur.price - bucket) > step * 1e-6) {
      if (out.length === rows) break;
      cur = { price: bucket, size: 0, total: 0, notional: 0 };
      out.push(cur);
    }
    cur.size += q;
    cur.notional += q * p;
    total += q;
    cur.total = total;
  }
  return out;
}

export function shapeBook(
  book: { bids: readonly BookLevel[]; asks: readonly BookLevel[] },
  step: number,
  rows: number,
): ShapedBook {
  const asks = groupSide(book.asks, "ask", step, rows);
  const bids = groupSide(book.bids, "bid", step, rows);
  const bestAsk = book.asks[0]?.[0];
  const bestBid = book.bids[0]?.[0];
  const spread = bestAsk !== undefined && bestBid !== undefined ? bestAsk - bestBid : null;
  const mid = bestAsk !== undefined && bestBid !== undefined ? (bestAsk + bestBid) / 2 : null;
  return {
    asks,
    bids,
    maxTotal: Math.max(asks.at(-1)?.total ?? 0, bids.at(-1)?.total ?? 0),
    spread,
    spreadPct: spread !== null && mid ? spread / mid : null,
    mid,
  };
}

/** Parse a raw `[price, size][]` side from the wire, dropping junk. */
export function cleanSide(raw: unknown): BookLevel[] {
  if (!Array.isArray(raw)) return [];
  const out: BookLevel[] = [];
  for (const l of raw) {
    if (!Array.isArray(l)) continue;
    const p = Number(l[0]);
    const q = Number(l[1]);
    if (p > 0 && q > 0 && Number.isFinite(p) && Number.isFinite(q)) out.push([p, q]);
  }
  return out;
}
