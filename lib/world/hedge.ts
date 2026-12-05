/**
 * Hedge and Floor arithmetic on World markets. Pure and client-safe, so the
 * ticket and the server agree on which bracket a position fears and how big
 * the hedge is.
 */
import type { WorldBracketOption, WorldMarket } from "./types";

/** Quotes older than this are disabled on the ticket; the client re-quotes every 5 s. */
export const QUOTE_TTL_MS = 15_000;
export const REQUOTE_MS = 5_000;
/** World trades in cents; anything smaller rounds to nothing. */
export const MIN_SPEND_USD = 0.01;

const live = (m: WorldMarket) => (m.status === "active" || m.status === "") && m.yesMint !== null;

/**
 * The bracket that hurts the position. Markets arrive ordered dovish → hawkish.
 * A long fears the hawkish tail: the most hawkish priced bracket above the
 * favourite ("50+ bps increase" when a 25 bp hike is the favourite). A short
 * fears the dovish side: the likeliest bracket below the favourite ("No change").
 */
export function defaultBracket(markets: WorldMarket[], side: "long" | "short"): WorldMarket | null {
  const ms = markets.filter(live);
  if (ms.length < 2) return null;
  let fav = 0;
  for (let i = 1; i < ms.length; i++) if ((ms[i].prob ?? 0) > (ms[fav].prob ?? 0)) fav = i;
  const priced = (m: WorldMarket) => m.yesAsk !== null;
  if (side === "long") {
    const tail = ms.slice(fav + 1).filter(priced);
    return tail.length ? tail[tail.length - 1] : null;
  }
  const tail = ms.slice(0, fav).filter(priced);
  return tail.length ? tail.reduce((a, b) => ((b.prob ?? 0) > (a.prob ?? 0) ? b : a)) : null;
}

/** Every bracket a trader may pick instead, favourite included, for the ticket's selector. */
export function bracketOptions(markets: WorldMarket[]): WorldBracketOption[] {
  return markets.filter(live).map((m) => ({ ticker: m.ticker, label: m.label, prob: m.prob }));
}

export interface CoverSize {
  /** Contracts to buy; each pays $1 if the outcome happens. */
  contracts: number;
  /** USD to send to World's order (contracts × ask, rounded up to the cent). */
  spendUsd: number;
  capped: boolean;
}

/**
 * Size a cover so it pays `wantedUsd` (the margin at risk) if it wins, at the
 * quoted ask, capped at what the top of the book shows.
 */
export function sizeCover(wantedUsd: number, ask: number, maxContracts: number | null): CoverSize | null {
  if (!(wantedUsd > 0) || !(ask > 0 && ask < 1)) return null;
  let contracts = Math.ceil(wantedUsd);
  let capped = false;
  if (maxContracts !== null && maxContracts >= 0 && contracts > maxContracts) {
    contracts = Math.floor(maxContracts);
    capped = true;
  }
  if (contracts < 1) return null;
  const spendUsd = Math.max(MIN_SPEND_USD, Math.ceil(contracts * ask * 100) / 100);
  return { contracts, spendUsd, capped };
}

/** "Pay $0.55 to get $25 back if …": the whole hedge in one sentence of money. */
export function payLine(payUsd: number, getUsd: number, pays: string): string {
  return `Pay ${usd(payUsd)} to get ${usd(getUsd)} back if ${pays}.`;
}

export function usd(x: number): string {
  if (x >= 100) return `$${Math.round(x).toLocaleString("en-US")}`;
  return `$${x.toFixed(2)}`;
}

/** Seconds since a quote, for the "quoted 3s ago" label. */
export function quoteAge(quotedAt: number, now: number): number {
  return Math.max(0, Math.floor((now - quotedAt) / 1000));
}

export function isStale(staleAt: number, now: number): boolean {
  return now >= staleAt;
}
