/**
 * One World market as Brace's market view shows it: the market and its
 * rules, World's top of book for both outcomes, recent fills, the
 * probability (or, for an Up/Down round, the asset's price) over its life,
 * past rounds, and the other outcomes of its event.
 *
 * World's documented reads behind it (docs.world.xyz, read 2026-12-08):
 *   GET /api/v1/market/{ticker}                           market, rulesPrimary/Secondary
 *   GET /api/v1/market/{ticker}/orderbook                 top of book, YES and NO
 *   GET /api/v1/market/{ticker}/percentage-history        YES % per bucket
 *   GET /api/v1/trades/by-market/{ticker}                 on-chain fills (swaps, redeems)
 *   GET /api/v1/events?seriesTicker=…&status=finalized    past rounds
 *
 * World publishes the top of book only (one level per side): its outcomes
 * trade against an AMM, so depth is the price World's Order API quotes for
 * a size. `depthLadder` turns those quotes into price levels.
 *
 * Pure and client-safe: no env, no key, no fetch.
 */
import { TOKEN_DECIMALS } from "./config";

export type Outcome = "yes" | "no";

/** Best bid and ask for one outcome, with the size at each (contracts). */
export interface BookTop {
  bid: number | null;
  ask: number | null;
  bidQty: number | null;
  askQty: number | null;
  /** Unix ms of World's snapshot. */
  at: number | null;
}

/** One on-chain fill on the market, as World's trade history lists it. */
export interface MarketTrade {
  id: string;
  signature: string;
  at: number;
  outcome: Outcome;
  action: "buy" | "sell";
  /** Price per contract, 0–1, from the fill's amounts. */
  price: number | null;
  /** Outcome contracts that changed hands. */
  contracts: number;
  /** USD (CASH) paid or received. */
  usd: number;
}

/** A closed round of the same series, newest first. */
export interface PastRound {
  ticker: string;
  openTime: number;
  closeTime: number;
  /** "up" when it closed at or above its open; null until World resolves it. */
  result: "up" | "down" | null;
  open: number | null;
  close: number | null;
}

/** Another outcome of the same event (a Fed bracket), for the Outcomes list. */
export interface SiblingMarket {
  ticker: string;
  label: string;
  prob: number | null;
  yesAsk: number | null;
}

export interface Point {
  t: number;
  p: number;
}

export interface WorldMarketView {
  ticker: string;
  eventTicker: string;
  /** "round": an Up/Down round; "event": one outcome of an event (a Fed bracket). */
  kind: "round" | "event";
  /** "SOL Up or Down · 15 min", "Fed Decision — December 2026". */
  title: string;
  /** What YES means: "SOL price up in next 15 mins?", "25 bps increase". */
  question: string;
  yesLabel: string;
  noLabel: string;
  asset: string | null;
  windowMin: number | null;
  status: string;
  result: Outcome | null;
  openTime: number;
  closeTime: number;
  /** Up/Down: the Chainlink open the close must beat, USD. */
  priceToBeat: number | null;
  closePrice: number | null;
  yesBid: number | null;
  yesAsk: number | null;
  noBid: number | null;
  noAsk: number | null;
  /** YES probability (book mid, else one side). */
  prob: number | null;
  volumeUsd: number;
  openInterestUsd: number;
  /** Market rules in World's words, timestamps rendered in UTC. */
  rules: string[];
  settlement: { name: string; url: string } | null;
  book: { yes: BookTop | null; no: BookTop | null };
  /** YES probability over the market's life (or the last week for event markets). */
  history: Point[];
  /** Up/Down: the asset's price over the round, from Phoenix's mark (not the settlement feed). */
  spot: Point[];
  trades: MarketTrade[];
  past: PastRound[];
  siblings: SiblingMarket[];
  url: string;
  eventUrl: string;
  /** The Brace calendar event an event market covers ("fed-2026-12-09"), for its quote and page. */
  braceEventId: string | null;
  /** Which reads failed (the view still renders what came back). */
  missing: ("book" | "trades" | "history" | "past" | "event" | "spot")[];
  asOf: number;
}

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const numOr = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

/** A probability inside (0, 1); 0 and 1 mean "no quote" on a live book. */
const p01 = (v: unknown) => {
  const n = numOr(v);
  return n !== null && n > 0 && n < 1 ? n : null;
};

/** GET /market/{ticker}/orderbook → both sides, timestamps in ms. */
export function parseBook(raw: unknown): { yes: BookTop | null; no: BookTop | null } {
  if (!isObj(raw)) throw new Error("orderbook is not an object");
  const side = (s: unknown): BookTop | null => {
    if (!isObj(s)) return null;
    const ts = numOr(s.ts);
    return { bid: p01(s.bid), ask: p01(s.ask), bidQty: numOr(s.bidQty), askQty: numOr(s.askQty), at: ts && ts > 0 ? ts * 1000 : null };
  };
  return { yes: side(raw.yes), no: side(raw.no) };
}

/**
 * GET /trades/by-market/{ticker} → fills, newest first. World lists the
 * transfer (input → output) rather than a price: a buy spends CASH for an
 * outcome token, a sell the reverse, so the price is CASH over contracts.
 * Redemptions are left out (they are settlement, not trading).
 */
export function parseTrades(raw: unknown, mints: { yes: string | null; no: string | null }): MarketTrade[] {
  if (!isObj(raw) || !Array.isArray(raw.trades)) throw new Error("expected trades[]");
  const out: MarketTrade[] = [];
  for (const t of raw.trades) {
    if (!isObj(t) || str(t.kind) !== "swap") continue;
    const side = str(t.side);
    const m = /^(buy|sell)_(yes|no)$/.exec(side);
    let action: "buy" | "sell";
    let outcome: Outcome;
    if (m) {
      action = m[1] as "buy" | "sell";
      outcome = m[2] as Outcome;
    } else {
      // No side: read it from the mints.
      const inM = str(t.inputMint);
      const outM = str(t.outputMint);
      const which = (x: string): Outcome | null => (x && x === mints.yes ? "yes" : x && x === mints.no ? "no" : null);
      if (which(outM)) {
        action = "buy";
        outcome = which(outM)!;
      } else if (which(inM)) {
        action = "sell";
        outcome = which(inM)!;
      } else continue;
    }
    const inAmt = (numOr(t.inputAmount) ?? 0) / TOKEN_DECIMALS;
    const outAmt = (numOr(t.outputAmount) ?? 0) / TOKEN_DECIMALS;
    const contracts = action === "buy" ? outAmt : inAmt;
    const usd = action === "buy" ? inAmt : outAmt;
    if (!(contracts > 0)) continue;
    const price = usd > 0 ? usd / contracts : null;
    const at = (numOr(t.blockTimestamp) ?? 0) * 1000;
    const sig = str(t.signature);
    out.push({ id: `${sig}:${numOr(t.eventIndex) ?? 0}`, signature: sig, at, outcome, action, price: price !== null && price > 0 && price < 1.5 ? price : null, contracts, usd });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** GET /market/{ticker}/percentage-history → YES % points, oldest first. */
export function parsePercentHistory(raw: unknown): Point[] {
  if (!isObj(raw) || !Array.isArray(raw.points)) throw new Error("expected points[]");
  return raw.points
    .filter(isObj)
    .map((pt) => ({ t: (numOr(pt.ts) ?? 0) * 1000, p: numOr(pt.percentage) ?? -1 }))
    .filter((pt) => pt.t > 0 && pt.p >= 0 && pt.p <= 1)
    .sort((a, b) => a.t - b.t);
}

const fmtUtc = (sec: number) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(sec * 1000) + " UTC";

/**
 * World's structured rules (`{ template, tokens }`) as one sentence:
 * string tokens substituted, timestamp tokens in UTC. A template with an
 * unknown token keeps the token's name rather than dropping words.
 */
export function renderRule(rule: unknown): string | null {
  if (!isObj(rule)) return null;
  const template = str(rule.template).trim();
  if (!template) return null;
  const tokens = isObj(rule.tokens) ? rule.tokens : {};
  const text = template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const tok = tokens[key];
    if (!isObj(tok)) return key;
    if (tok.type === "timestamp") {
      const n = numOr(tok.value);
      return n && n > 0 ? fmtUtc(n) : key;
    }
    return str(tok.value) || key;
  });
  // Rules are third-party text: plain, one line, capped.
  return text.replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").slice(0, 600);
}

/** A market's rules, primary then secondary. */
export function rulesOf(m: unknown): string[] {
  if (!isObj(m)) return [];
  return [renderRule(m.rulesPrimary), renderRule(m.rulesSecondary)].filter((r): r is string => !!r);
}

/** One rung of depth: buying `usd` more gets `contracts` more at `price` each (marginal). */
export interface DepthLevel {
  /** Marginal price of this rung, 0–1. */
  price: number;
  contracts: number;
  usd: number;
  /** Running totals: what a buy through this rung costs and gets in all. */
  cumUsd: number;
  cumContracts: number;
  /** Average price of a buy through this rung. */
  avg: number;
}

/**
 * Quotes for growing sizes (spend → contracts out) as price levels: each
 * rung is what the next slice of money buys, so the ladder reads like an
 * order book's asks. Quotes are sorted by size; a quote that buys fewer
 * contracts than a smaller one (the book moved between quotes) is dropped.
 */
export function depthLadder(quotes: { usd: number; contracts: number }[]): DepthLevel[] {
  const qs = quotes.filter((q) => q.usd > 0 && q.contracts > 0).sort((a, b) => a.usd - b.usd);
  const out: DepthLevel[] = [];
  let prevUsd = 0;
  let prevC = 0;
  for (const q of qs) {
    const dUsd = q.usd - prevUsd;
    const dC = q.contracts - prevC;
    if (!(dUsd > 0) || !(dC > 0)) continue;
    out.push({ price: dUsd / dC, contracts: dC, usd: dUsd, cumUsd: q.usd, cumContracts: q.contracts, avg: q.usd / q.contracts });
    prevUsd = q.usd;
    prevC = q.contracts;
  }
  return out;
}

/** Spend sizes the depth ladder quotes, USD. */
export const DEPTH_SIZES = [5, 25, 100, 500, 2_000] as const;

/** "Bought 2 Up · $1.00 (45.5¢)": a fill in words, World's activity style. */
export function tradeLine(t: MarketTrade, labels: { yes: string; no: string }): string {
  const verb = t.action === "buy" ? "Bought" : "Sold";
  const n = t.contracts >= 10 ? Math.round(t.contracts).toLocaleString("en-US") : (Math.round(t.contracts * 100) / 100).toString();
  return `${verb} ${n} ${t.outcome === "yes" ? labels.yes : labels.no}`;
}

/** Payout multiple of a price (1 / price): "1.59x". */
export function multiple(price: number | null): string {
  if (price === null || !(price > 0)) return "—";
  const m = 1 / price;
  return `${m >= 10 ? m.toFixed(1) : m.toFixed(2)}x`;
}

/** Cents with one decimal under 10¢ and whole cents above: "4.5¢", "63¢". */
export function cents(x: number | null): string {
  if (x === null) return "—";
  const c = x * 100;
  return `${c < 10 ? Math.round(c * 10) / 10 : Math.round(c)}¢`;
}

/** Rolling slugs for a round that is always the live one: "sol-15m" → SOL, 15. */
export function parseRoundSlug(slug: string): { asset: string; windowMin: number } | null {
  const m = /^([a-z]+)-(5m|15m|1h|60m)$/i.exec(slug.trim());
  if (!m) return null;
  const w = m[2].toLowerCase();
  return { asset: m[1].toUpperCase(), windowMin: w === "5m" ? 5 : w === "15m" ? 15 : 60 };
}

export const roundSlug = (asset: string, windowMin: number) => `${asset.toLowerCase()}-${windowMin === 60 ? "1h" : `${windowMin}m`}`;
