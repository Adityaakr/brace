/**
 * World shapes Brace uses, normalised from World's documented responses
 * (docs.world.xyz, Metadata and Order OpenAPI specs read 2026-12-05).
 * Plain data: safe to import in client components.
 */

/** One outcome market of an event, e.g. "50+ bps increase" on the Fed. */
export interface WorldMarket {
  ticker: string;
  eventTicker: string;
  title: string;
  /** What YES means, e.g. "25 bps increase". */
  label: string;
  /** What NO means. */
  noLabel: string;
  status: string;
  /** Probabilities in [0, 1]; null when that side has no quote. */
  yesBid: number | null;
  yesAsk: number | null;
  noBid: number | null;
  noAsk: number | null;
  /** Mid (or the one side quoted), the number a chip shows. Null without quotes. */
  prob: number | null;
  /** USD traded, all time. */
  volumeUsd: number;
  /** USD of open interest. */
  openInterestUsd: number;
  openTime: number;
  closeTime: number;
  /** Outcome mints under CASH; null until the market is initialised on-chain. */
  yesMint: string | null;
  noMint: string | null;
  url: string;
  /** Up/Down rounds: the Chainlink open price the close must beat (USD); null until it lands. */
  openPrice?: number | null;
  /** Up/Down rounds: the Chainlink close (USD); null until the round settles. */
  closePrice?: number | null;
  /** "yes" / "no" once World has resolved the market, else "". */
  result?: string;
  /** World's rules for the market, rendered (lib/world/market.ts `rulesOf`). */
  rules?: string[];
}

/** Where World says a market settles from (event-level `settlementSources`). */
export interface WorldSettlementSource {
  name: string;
  url: string;
}

export interface WorldEvent {
  ticker: string;
  seriesTicker: string;
  title: string;
  subtitle: string;
  /** Release / strike time, epoch ms (null when World lists none). */
  strikeAt: number | null;
  mutuallyExclusive: boolean;
  volumeUsd: number;
  openInterestUsd: number;
  trades24h: number | null;
  /** Settlement sources World names for the event (Chainlink stream, league site, …). */
  settlementSources?: WorldSettlementSource[];
  /** Up/Down window, e.g. "15 minutes" (event metadata `strike_period`). */
  strikePeriod?: string | null;
  /** Markets ordered dovish → hawkish for macro events, else as listed. */
  markets: WorldMarket[];
  url: string;
}

export interface WorldHistory {
  eventTicker: string;
  series: { ticker: string; points: { t: number; p: number }[] }[];
}

export interface WorldPosition {
  marketTicker: string;
  eventTicker: string;
  title: string;
  shortTitle: string;
  outcome: "yes" | "no";
  outcomeMint: string;
  /** Contracts held (each pays $1 if it wins). */
  contracts: number;
  avgEntry: number;
  costUsd: number;
  mark: number | null;
  valueUsd: number | null;
  pnlUsd: number | null;
  pnlPct: number | null;
  status: string;
  url: string;
}

/** Hedge pays on a macro outcome; Floor pays when the release hour closes the wrong way. */
/** Up/Down: buy Up or Down on one World round directly (the World card on the trade page). */
export type WorldCoverKind = "hedge" | "floor" | "updown";

export interface WorldCoverRequest {
  kind: WorldCoverKind;
  /** Brace event id, e.g. "fed-2026-12-09". */
  eventId: string;
  /** Position side: a long fears the hawkish tail, a short fears "no change". */
  side: "long" | "short";
  /** Perp symbol, for Floor: "SOL-PERP" or "SOL". */
  symbol?: string;
  /** World market to buy; defaults to the bracket that hurts `side`. Hedge only. */
  market?: string;
  /** USD the hedge should pay if it wins: the margin at risk. */
  payoutUsd: number;
  /**
   * USD to spend instead of a payout to reach (the market view's ticket):
   * the order is priced for this spend and not capped at the top of book.
   */
  spendUsd?: number;
  /** Hedge with `market` set: which outcome of that market to buy (default YES). */
  outcome?: "yes" | "no";
  /** User wallet: present only when asking for a transaction to sign. */
  wallet?: string;
  slippageBps?: number;
}

export interface WorldBracketOption {
  ticker: string;
  label: string;
  prob: number | null;
}

/** A priced World order. Never carries a key or anything private. */
export interface WorldCoverQuote {
  state: "ok";
  kind: WorldCoverKind;
  eventId: string;
  eventTicker: string;
  marketTicker: string;
  /** What has to happen for it to pay, in a trader's words. */
  pays: string;
  side: "yes" | "no";
  options: WorldBracketOption[];
  /** USD in (USDC), what the trader pays. */
  payUsd: number;
  /** USD back if it wins: contracts × $1. */
  getUsd: number;
  contracts: number;
  /** Effective price per contract, 0–1. */
  price: number;
  /** Contracts the top of the book shows right now. */
  maxContracts: number | null;
  /** True when the wanted payout was cut to the book's size. */
  capped: boolean;
  wantedUsd: number;
  priceImpactPct: number;
  slippageBps: number;
  quotedAt: number;
  /** Re-quote before this; the ticket disables a quote past it. */
  staleAt: number;
  /** Unsigned base64 transaction, only when a wallet was given. */
  transaction: string | null;
  lastValidBlockHeight: number | null;
  url: string;
  /** Whether this visitor may buy it (World live, country allowed and confirmed). */
  executable: boolean;
  blockedReason: string | null;
  /** True when only the residence confirmation is missing: the ticket shows the form. */
  needsAttest: boolean;
}

export interface WorldCoverRefusal {
  state: "unavailable" | "restricted" | "no-market" | "refused" | "error";
  kind: WorldCoverKind;
  eventId: string;
  reason: string;
  /** A deep link that still works: the World page for this market, the bracket named. */
  fallback: { url: string; label: string } | null;
  options?: WorldBracketOption[];
}

export type WorldCoverResult = WorldCoverQuote | WorldCoverRefusal;

export interface WorldStatus {
  configured: boolean;
  state: "live" | "unavailable" | "down";
  note: string;
}

export type ConfirmState = "pending" | "confirmed" | "failed" | "expired";
