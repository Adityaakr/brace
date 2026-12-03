/**
 * Types for event odds, hedge and floor quotes, and venue execution.
 *
 * Same conventions as lib/types.ts: plain JSON data, prices of binary
 * contracts are dollars per $1 contract in [0, 1], probabilities are
 * fractions, times are epoch ms.
 */
import type { EventKind, Side } from "@/lib/types";

/** Venues Brace can read odds from or route protective orders to. */
export type VenueId = "kalshi" | "world" | "dflow";

/**
 * Whether a venue can be used right now.
 *  - live: answering, quotes are real
 *  - fixture: no credentials; quotes come from recorded fixtures (dev/demo only)
 *  - disabled: feature flag off or credentials missing
 *  - dormant: probed and found not serving (DFlow prediction markets)
 *  - down: circuit breaker open after repeated failures
 */
export type VenueState = "live" | "fixture" | "disabled" | "dormant" | "down";

/**
 * How a ticket can be executed when the user is allowed to.
 *  - in-app: Brace builds a transaction the user signs in their wallet
 *  - external: Brace deep-links to the venue, where the user trades on their own account
 *  - none: information only
 */
export type ExecutionMode = "in-app" | "external" | "none";

export interface VenueStatus {
  venue: VenueId;
  state: VenueState;
  execution: ExecutionMode;
  /** Human sentence explaining the state, shown in the UI. */
  note: string;
}

/** One price level of one side of a binary book: price per contract and contracts available. */
export interface BookLevel {
  price: number;
  size: number;
}

/**
 * Executable asks for both sides of a binary market, best (cheapest) first.
 * Kalshi only publishes bids; a YES ask at p is a NO bid at 1 - p.
 */
export interface Orderbook {
  venue: VenueId;
  marketTicker: string;
  yesAsks: BookLevel[];
  noAsks: BookLevel[];
  /** When the book was read (epoch ms). */
  asOf: number;
}

/** One binary contract as Brace sees it, normalised across venues. */
export interface Contract {
  venue: VenueId;
  ticker: string;
  eventTicker: string;
  seriesTicker: string;
  title: string;
  /** Label for the YES outcome, e.g. "Hike >25bps", "Above 3.5%", "$65 or above". */
  yesLabel: string;
  noLabel: string;
  yesBid: number;
  yesAsk: number;
  /** Contracts offered at the best YES ask (top of book only). */
  yesAskSize: number;
  noBid: number;
  noAsk: number;
  lastPrice: number;
  volume: number;
  openInterest: number;
  /** Trading opens / closes (epoch ms). */
  openTime: number;
  closeTime: number;
  /** Venue lifecycle status; only "active" markets can be bought. */
  status: string;
  /** Strike semantics for ladders. */
  strike: {
    type: "greater" | "less" | "between" | "custom";
    floor: number | null;
    cap: number | null;
  };
  /** Deep link to the venue's page for this market. */
  url: string;
  /** On-chain outcome mints, for venues that trade SPL outcome tokens (World). */
  mints?: { yes: string; no: string };
}

/** Mid probability of YES, falling back to the last trade when the book is one-sided. */
export function midProb(c: Pick<Contract, "yesBid" | "yesAsk" | "lastPrice">): number {
  const { yesBid, yesAsk, lastPrice } = c;
  if (yesAsk > 0 && yesAsk <= 1) return (yesBid + yesAsk) / 2;
  if (yesBid > 0) return yesBid;
  return lastPrice;
}

/** One outcome of a scheduled event, with the market's probability. */
export interface EventOutcome {
  ticker: string;
  label: string;
  /** Mid probability, renormalised across the outcomes for categorical events. */
  prob: number;
  yesBid: number;
  yesAsk: number;
  volume: number;
}

/** What the prediction market prices for one Brace slate event. */
export interface EventOdds {
  eventId: string;
  eventKind: EventKind;
  venue: VenueId;
  venueEventTicker: string;
  title: string;
  /** "categorical": mutually exclusive outcomes (Fed). "ladder": P(value above strike). */
  shape: "categorical" | "ladder";
  outcomes: EventOutcome[];
  /** Most likely outcome (categorical) or the implied median (ladder). */
  headline: string;
  /** Ladder only: implied median of the released value, in the ladder's units. */
  median: number | null;
  unit: string | null;
  closeTime: number;
  url: string;
  fetchedAt: number;
}

/** One strike of a price ladder: P(price at expiry is above strike). */
export interface LadderPoint {
  strike: number;
  /** Monotone (non-increasing in strike) mid probability of finishing above. */
  pAbove: number;
  contract: Contract;
}

/** A venue's price ladder for one asset at one expiry. */
export interface PriceLadder {
  venue: VenueId;
  asset: string;
  eventTicker: string;
  expiry: number;
  points: LadderPoint[];
  /** Implied median price at expiry. */
  median: number | null;
  /**
   * Implied standard deviation of the log price at expiry, from the 16th and
   * 84th percentiles. A market-implied input for the odds engine.
   */
  impliedLogSd: number | null;
  fetchedAt: number;
}

/** One leg of a ticket: buy `contracts` of one side of one market. */
export interface TicketLeg {
  venue: VenueId;
  marketTicker: string;
  side: "yes" | "no";
  label: string;
  /** Contracts the leg buys (each pays $1 if it wins). */
  contracts: number;
  /** Contracts wanted before depth limits. */
  wanted: number;
  avgPrice: number;
  /** Highest price level the fill reaches. */
  worstPrice: number;
  premium: number;
  fee: number;
  /** premium + fee. */
  cost: number;
  /** Number of book levels consumed. */
  levels: number;
  url: string;
}

export type TicketKind = "hedge" | "floor" | "touch" | "window";

export interface Ticket {
  /** Deterministic id: hash of the legs, so execute can verify it re-quotes the same thing. */
  id: string;
  kind: TicketKind;
  venue: VenueId;
  positionId: string;
  eventId: string;
  title: string;
  /** One-line plain description of what the ticket buys and when it pays. */
  summary: string;
  legs: TicketLeg[];
  cost: number;
  /** Best-case payout (every leg wins), $. */
  maxPayout: number;
  /** Loss if the position is liquidated with no cover, from current mark. */
  lossAtLiq: number;
  /**
   * Signed P&L of position + cover, $ (negative = you lose that much):
   * keepIfRight: the event passes quietly; you keep the position and pay the cost.
   */
  keepIfRight: number;
  /** Worst case with cover: liquidated and the cover pays nothing (basis risk). */
  worstCase: number;
  /** Liquidated and the cover pays in full. */
  coveredLoss: number;
  /** Implied chance the cover pays (avg price of the main leg). */
  impliedPayoutOdds: number;
  fill: "full" | "partial" | "none";
  /** Notes the ticket must carry: basis risk, expiry wick risk, thin book. */
  caveats: string[];
  expiresAt: number;
  quotedAt: number;
}

/** Context for whether the current user may buy on a venue. */
export interface GateDecision {
  venue: VenueId;
  /** True only when the venue is live, the IP country and the attested residence are both allowed. */
  allowed: boolean;
  mode: ExecutionMode;
  ipCountry: string | null;
  attestedCountry: string | null;
  reasons: string[];
}

/** Position fields the quote engine needs (a subset of lib/types Position). */
export interface QuotePosition {
  id: string;
  symbol: string;
  side: Side;
  /** Absolute size in base units. */
  size: number;
  markPrice: number;
  entryPrice?: number;
  notional?: number;
}

export interface QuoteRequest {
  position: QuotePosition;
  /** Price at which the position liquidates (from lib/odds). */
  liquidationPrice: number;
  event: { id: string; kind: EventKind; releaseAt: number; title?: string };
  /** End of the risk window (epoch ms); default release + 60 min. */
  windowEnd?: number;
  /** Which ticket kinds to quote; default all. */
  kinds?: TicketKind[];
  /** Max total cost per ticket, $. */
  budget?: number;
  /** Target payout, $; default the loss at liquidation. */
  cover?: number;
}

export interface QuoteResponse {
  tickets: Ticket[];
  gate: Record<VenueId, GateDecision>;
  venues: VenueStatus[];
  /** Upstream calls and cache hits spent on this quote (measurement). */
  cost: { upstreamCalls: number; cacheHits: number; ms: number };
  /** Why kinds that returned no ticket were skipped. */
  skipped: { kind: TicketKind; reason: string }[];
}
