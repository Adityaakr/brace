/**
 * One open perp position on any Solana venue, normalised for "My risk".
 * Every adapter maps its venue's payload into this shape; the "no liquidation
 * price" sentinels (Phoenix −1, Pacifica negative, BULK and Bullet 0) become
 * `liq: null` with a `liqNote` saying why, so the UI never shows a fake level.
 */
import type { MarginMode, Side } from "@/lib/types";

export type Venue = "phoenix" | "jupiter-perps" | "pacifica" | "bulk" | "bullet";

export const VENUE_LABEL: Record<Venue, string> = {
  phoenix: "Phoenix",
  "jupiter-perps": "Jupiter Perps",
  pacifica: "Pacifica",
  bulk: "BULK",
  bullet: "Bullet",
};

/** Venue order for "My risk": Phoenix first, then the brief's order. */
export const VENUES: Venue[] = ["phoenix", "jupiter-perps", "pacifica", "bulk", "bullet"];

export interface VenuePosition {
  venue: Venue;
  /** Stable within a venue: `${venue}:${account}:${symbol}[:iso]`. */
  id: string;
  /** Base asset as Brace names it: "SOL", "BTC", "ETH", "HYPE". */
  symbol: string;
  /** The venue's own market name, e.g. "SOL-USD" or a Jupiter mint. */
  venueSymbol: string;
  side: Side;
  /** |size| × mark, USD. */
  sizeUsd: number;
  /** Absolute size in base units. */
  size: number;
  entry: number;
  mark: number;
  /** Liquidation price, or null when the venue reports none. */
  liq: number | null;
  /** Why `liq` is null, or a caveat on it. */
  liqNote?: string;
  /** Effective leverage: notional ÷ the collateral backing it. */
  leverage: number;
  marginMode: MarginMode;
  /** Collateral backing the position, USD (account equity for cross). */
  collateralUsd: number | null;
  unrealizedPnl: number | null;
}

export interface VenueSnapshot {
  venue: Venue;
  address: string;
  positions: VenuePosition[];
  /** Account equity, USD; null when the venue has no account for the address. */
  equityUsd: number | null;
  /** True when the venue has no account for this address (not an error). */
  empty: boolean;
  /** When Brace read the venue (epoch ms). */
  asOf: number;
  /** Set when the read failed; positions are then empty. */
  error?: string;
}

export interface Portfolio {
  address: string;
  asOf: number;
  venues: VenueSnapshot[];
  /** All positions across venues, largest first. */
  positions: VenuePosition[];
  totalSizeUsd: number;
}

/** Common adapter contract. */
export interface VenueAdapter {
  venue: Venue;
  read(address: string): Promise<VenueSnapshot>;
}

/** "SOL-USD", "SOL-PERP", "SOL" → "SOL". */
export function baseSymbol(s: string): string {
  return s.toUpperCase().replace(/[-_/](USD[CT]?|PERP)$/, "");
}

export const num = (x: unknown): number => {
  const n = typeof x === "number" ? x : Number(x);
  return Number.isFinite(n) ? n : NaN;
};
