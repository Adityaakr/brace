/**
 * Wire shapes for Brace AI: what the browser sends, and the newline-delimited
 * JSON events the route streams back. The browser never sees model blocks,
 * tool inputs or tool results. It sees answer text, each data read as a step
 * (what it read, how long it took, what came back), cards built from the data
 * those reads returned, the sources with their links, and follow-up questions.
 */

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/** What the page the question came from is about. */
export type ChatContext = { kind: "event"; id: string } | { kind: "market"; symbol: string } | { kind: "page"; path: string };

export interface ChatRequest {
  messages: ChatTurn[];
  context?: ChatContext;
}

export interface EventCard {
  kind: "event";
  id: string;
  href: string;
  title: string;
  /** ISO time. */
  at: string;
  timeKnown: boolean;
  impact: "high" | "medium" | "low";
  category: string;
  crowd?: string;
  /** The market it moves most, with the 1σ move and 20x liq odds (fractions). */
  lead?: { symbol: string; move: number; odds20: number | null };
}

export interface MarketCard {
  kind: "market";
  symbol: string;
  href: string;
  name: string;
  mark: number | null;
  change24h: number | null;
  /** Worst-side isolated liq odds at 10x (or the max) through its next event, fraction. */
  odds10: number | null;
  /** Worst-side isolated liq odds at 20x (or the max) through its next event, fraction. */
  odds20: number | null;
  /** The market's max leverage: under 20 (or 10), the odds above are at the max, and say so. */
  maxLeverage?: number;
  nextEvent?: { id: string; title: string; at: string };
}

/** One liq_odds read: a hypothetical isolated position through an event (fractions). */
export interface OddsCard {
  kind: "odds";
  symbol: string;
  href: string;
  side: "long" | "short";
  /** Leverage asked for, and the leverage the model used (capped at the market max). */
  asked: number;
  leverage: number;
  /** Price move to liquidation. */
  distance: number;
  withEvent: number;
  quiet: number;
  event: { id: string; title: string; href: string; at: string } | null;
}

/** World's open Up/Down rounds for one asset, as get_world_markets read them. */
export interface WorldCard {
  kind: "world";
  asset: string;
  /** Brace's trade page for the asset, where the rounds are bought in the user's own wallet. */
  href: string;
  rounds: { window: string; priceToBeat: number | null; up: number | null; upAsk: number | null; downAsk: number | null; closesAt: string }[];
}

/** The Phoenix markets one event moves most, as get_event read them (fractions). */
export interface MovesCard {
  kind: "moves";
  event: { id: string; title: string; href: string };
  /** `max`: the market's max leverage when under 20; then `odds20` (and `odds10` under 10) is at the max. */
  rows: { symbol: string; href: string; move: number; odds10: number | null; odds20: number; safe: number; max?: number }[];
}

export type Card = EventCard | MarketCard | OddsCard | WorldCard | MovesCard;

/** A source the answer read, with a link when Brace has one. */
export interface SourceRef {
  name: string;
  url?: string;
}

export type StreamEvent =
  | { t: "meta"; id: string; model: string }
  /** A data read started: its tool, what it is doing now and once done ("Reading…" / "Read…"), and what it reads. */
  | { t: "step"; id: string; tool: string; label: string; past: string; detail?: string }
  /** That read finished: how long it took, whether it answered, and what came back. */
  | { t: "step_done"; id: string; ms: number; ok: boolean; detail?: string; summary?: string }
  | { t: "text"; d: string }
  | { t: "cards"; cards: Card[] }
  /**
   * Where the answer's data came from, in the order read: `sources` as names or ids (for source
   * marks), `refs` the same list with a link where Brace has one.
   */
  | { t: "sources"; sources: string[]; refs?: SourceRef[] }
  /** Questions to ask next, about what this answer read. */
  | { t: "next"; questions: string[] }
  | { t: "done"; stop: "end" | "max_tokens" | "refusal" | "rounds" }
  | { t: "error"; code: ErrorCode; message: string };

export type ErrorCode = "disabled" | "bad_request" | "too_long" | "rate_limited" | "busy" | "unavailable" | "network" | "internal";
