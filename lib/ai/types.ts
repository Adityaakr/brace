/**
 * Wire shapes for Brace AI: what the browser sends, and the newline-delimited
 * JSON events the route streams back. The browser never sees model blocks,
 * tool inputs or tool results, only text, tool progress and the cards for
 * events and markets the answer cites.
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
  /** Worst-side isolated liq odds at 20x (or the max) through its next event, fraction. */
  odds20: number | null;
  nextEvent?: { id: string; title: string; at: string };
}

export type Card = EventCard | MarketCard;

export type StreamEvent =
  | { t: "meta"; id: string; model: string }
  | { t: "tool"; name: string; label: string }
  | { t: "text"; d: string }
  | { t: "cards"; cards: Card[] }
  /** Where the answer's data came from (source names or ids, for source marks), in the order read. */
  | { t: "sources"; sources: string[] }
  | { t: "done"; stop: "end" | "max_tokens" | "refusal" | "rounds" }
  | { t: "error"; code: ErrorCode; message: string };

export type ErrorCode = "disabled" | "bad_request" | "too_long" | "rate_limited" | "busy" | "unavailable" | "network" | "internal";
