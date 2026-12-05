/**
 * Crowd odds: what prediction markets price for the events Brace tracks.
 *
 * One normalised shape (`CrowdMarket`) across every source, so the Odds tab,
 * event pages and the landing page render any venue the same way and always
 * carry the source name and the time the source was read.
 *
 * Units follow lib/types.ts: probabilities are fractions in [0, 1], prices of
 * binary contracts are dollars per $1 contract, times are epoch ms.
 */

/** Where a crowd price comes from. */
export type CrowdSource = "polymarket" | "hyperliquid" | "kalshi" | "jupiter";

export const SOURCE_LABEL: Record<CrowdSource, string> = {
  polymarket: "Polymarket",
  hyperliquid: "Hyperliquid",
  kalshi: "Kalshi",
  jupiter: "Jupiter",
};

/** Odds-tab sections, in display order. */
export type CrowdTopic =
  | "fed"
  | "central-banks"
  | "inflation"
  | "jobs"
  | "growth"
  | "crypto-targets"
  | "earnings"
  | "politics"
  | "sports";

export const TOPIC_LABEL: Record<CrowdTopic, string> = {
  fed: "Fed path",
  "central-banks": "Central banks",
  inflation: "Inflation",
  jobs: "Jobs",
  growth: "Growth",
  "crypto-targets": "Crypto price targets",
  earnings: "Earnings",
  politics: "Politics",
  sports: "Sports",
};

export const TOPIC_ORDER: CrowdTopic[] = ["fed", "central-banks", "inflation", "jobs", "growth", "crypto-targets", "earnings", "politics", "sports"];

/**
 * Shape of the question.
 *  - categorical: mutually exclusive outcomes summing to one (Fed: hold / +25 / +50)
 *  - buckets: mutually exclusive ranges of a released number (CPI 3.6%, 3.7%, …)
 *  - touch: independent "price touches K before T" questions, one per strike
 *  - binary: a single yes/no question (shutdown by Dec 12?)
 *  - matchup: two sides of a game
 */
export type CrowdShape = "categorical" | "buckets" | "touch" | "binary" | "matchup";

export interface CrowdOutcome {
  label: string;
  /** Mid probability; renormalised across outcomes for categorical/buckets/matchup. */
  prob: number;
  bid: number | null;
  ask: number | null;
  /** Source's own id for the outcome (CLOB token id, HL coin "#199900", Kalshi ticker). */
  ref: string;
  /** Touch ladders: the strike and its direction. */
  strike?: number;
  direction?: "up" | "down";
  /** True once the venue has settled this outcome (a touched strike, for example). */
  settled?: boolean;
}

export interface CrowdMarket {
  /** Stable id: `${source}:${source event id}`. */
  id: string;
  source: CrowdSource;
  topic: CrowdTopic;
  /** Catalog key this market answered, e.g. "fed", "boe", "sol-week". */
  key: string;
  title: string;
  shape: CrowdShape;
  outcomes: CrowdOutcome[];
  /** One line: "25 bp hike 95%", "Median 3.7%", "Chiefs 54%". */
  headline: string;
  /** Lifetime traded volume in USD, when the source reports it. */
  volumeUsd: number | null;
  /** Traded in the last 24 hours, USD, when the source reports it. */
  volume24hUsd?: number | null;
  /** Resting liquidity on the book, USD, when the source reports it. */
  liquidityUsd?: number | null;
  /** The venue's resolution rules, first paragraph, trimmed (Polymarket). */
  rules?: string;
  /** Where the venue says the answer comes from (a URL), when it names one. */
  resolutionSource?: string;
  /** When the question closes or resolves (epoch ms), null when unknown. */
  closesAt: number | null;
  /** Deep link to the market on the source's site. */
  url: string;
  /** Underlying asset for crypto price targets ("SOL"). */
  underlying?: string;
  /** Kind of Brace calendar event this question resolves on (to join with the calendar). */
  calendarKind?: string;
  /** When Brace read the source (epoch ms). */
  asOf: number;
  /** True when served from cache past its freshness because the source was failing. */
  stale?: boolean;
}

/** A board section: markets for one topic, best source first. */
export interface CrowdSection {
  topic: CrowdTopic;
  label: string;
  markets: CrowdMarket[];
}

/** Health of one source, for the status bar and docs. */
export interface CrowdSourceStatus {
  source: CrowdSource;
  label: string;
  enabled: boolean;
  /** Why a source is off ("KALSHI_PUBLIC_DISPLAY=0"). */
  note?: string;
}

export interface CrowdBoard {
  asOf: number;
  sections: CrowdSection[];
  sources: CrowdSourceStatus[];
  /** Upstream calls and cache hits spent building this board (measurement). */
  cost: { upstreamCalls: number; cacheHits: number; ms: number };
  /** Catalog entries no enabled source could answer (shown as "no market"). */
  missing: string[];
}
