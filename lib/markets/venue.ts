/**
 * The provider interface every venue implements. Adding a venue means one
 * class that answers these reads; the quote engine, event odds and the
 * execute flow are venue-agnostic.
 */
import type { EventKind } from "@/lib/types";
import type { Meter } from "./metrics";
import type { BookLevel, Contract, Orderbook, PriceLadder, Ticket, VenueId, VenueStatus } from "./types";

export interface SlateEventRef {
  id: string;
  kind: EventKind;
  releaseAt: number;
  title?: string;
}

/** The contracts a venue lists for one slate event. */
export interface EventContracts {
  venue: VenueId;
  eventTicker: string;
  title: string;
  /** "categorical": one market per outcome (Fed). "ladder": P(value above strike) per market. */
  shape: "categorical" | "ladder";
  contracts: Contract[];
  /** Unit of ladder strikes, e.g. "jobs" or "%". */
  unit: string | null;
  url: string;
}

/** What the user's wallet or browser must do to execute a ticket. */
export type ExecutionPlan =
  | { mode: "external"; venue: VenueId; url: string; legs: { ticker: string; side: "yes" | "no"; contracts: number; limitPrice: number }[] }
  | { mode: "sign"; venue: VenueId; transactions: { leg: string; base64: string; lastValidBlockHeight: number | null }[] };

export interface ExecuteContext {
  /** The user's Solana wallet that will sign (in-app venues). */
  wallet?: string;
  /** Max slippage over the quoted worst price, in basis points of $1. */
  slippageBps: number;
  meter?: Meter;
}

export interface VenueProvider {
  readonly id: VenueId;
  status(): VenueStatus;
  /** Contracts this venue lists for a slate event, or null when it lists none. */
  eventContracts(ev: SlateEventRef, meter?: Meter): Promise<EventContracts | null>;
  /** Price ladder for `asset` with the earliest active expiry at or after `after`. */
  priceLadder(asset: string, after: number, meter?: Meter): Promise<PriceLadder | null>;
  /** Touch contracts ("price touches K before expiry") for `asset`, both directions. */
  touchContracts(asset: string, at: number, meter?: Meter): Promise<Contract[]>;
  /** Optional: an Up/Down market whose window contains `at` (World's crypto windows). */
  windowContract?(asset: string, at: number, meter?: Meter): Promise<Contract | null>;
  orderbook(ticker: string, meter?: Meter): Promise<Orderbook>;
  /** Taker fee for a set of fills on one market. */
  takerFee(fills: BookLevel[], contract: Contract): number;
  /** Turn a fresh ticket into what the client must do to execute it. */
  prepareExecution(ticket: Ticket, ctx: ExecuteContext): Promise<ExecutionPlan>;
}

/** Phoenix symbol → venue asset code: "SOL-PERP" → "SOL". */
export function assetOf(symbol: string): string {
  return symbol.toUpperCase().replace(/[-_/]?(PERP|USD|USDC)$/, "");
}
