/**
 * The questions the Odds tab tracks, and where each source lists them.
 *
 * Polymarket entries point at a *series* (fomc, us-annual-inflation, …), not
 * a dated event: the provider reads the next open event in the series, so the
 * board rolls from December's Fed to January's with no code change. Series
 * ids were read from Gamma on 2026-12-03 (`event.series[0].id`).
 *
 * Hyperliquid entries name a HIP-4 template (policyRateDecision, priceTouch,
 * sportsContestWinner) that the provider matches in `outcomeMeta`.
 *
 * Kalshi entries are answered by the existing lib/markets Kalshi provider for
 * the matching calendar event, and only when KALSHI_PUBLIC_DISPLAY is on.
 */
import type { CrowdTopic } from "./types";

export interface PolymarketRef {
  /** Gamma series id; the next open event in it is read. */
  seriesId?: string;
  /** Fixed event slug, for one-off questions with no series. */
  slug?: string;
  /**
   * Upcoming games by tag (NFL is tag 450): reads moneyline *markets*, not
   * events, because each game event carries ~300 prop markets (~1 MB/game).
   */
  games?: { tagId: string; take: number };
}

export type HyperliquidRef =
  | { template: "policyRateDecision"; institution: string }
  | { template: "priceTouch"; underlying: string }
  | { template: "sportsContestWinner"; competition: string };

export interface CatalogEntry {
  key: string;
  topic: CrowdTopic;
  /** Title Brace shows when the source's own title is long or dated. */
  title: string;
  /** Brace calendar kind the question resolves on (joins odds to calendar rows). */
  calendarKind?: string;
  underlying?: string;
  polymarket?: PolymarketRef;
  hyperliquid?: HyperliquidRef;
  /** Kalshi via lib/markets for this calendar kind (jobs, cpi, fomc). */
  kalshi?: { kind: "jobs" | "cpi" | "fomc" };
}

export const CATALOG: CatalogEntry[] = [
  // Rates
  { key: "fed", topic: "fed", title: "Fed decision", calendarKind: "fomc", polymarket: { seriesId: "35" }, hyperliquid: { template: "policyRateDecision", institution: "Federal Open Market Committee" }, kalshi: { kind: "fomc" } },
  { key: "boc", topic: "central-banks", title: "Bank of Canada decision", calendarKind: "boc", polymarket: { seriesId: "10610" } },
  { key: "snb", topic: "central-banks", title: "Swiss National Bank decision", calendarKind: "snb", polymarket: { seriesId: "12820" } },
  { key: "ecb", topic: "central-banks", title: "ECB decision", calendarKind: "ecb", polymarket: { seriesId: "10013" } },
  { key: "boe", topic: "central-banks", title: "Bank of England decision", calendarKind: "boe", polymarket: { seriesId: "10472" } },
  { key: "boj", topic: "central-banks", title: "Bank of Japan decision", calendarKind: "boj", polymarket: { seriesId: "10474" } },
  // Inflation
  { key: "cpi", topic: "inflation", title: "CPI, year on year", calendarKind: "cpi", polymarket: { seriesId: "10007" }, kalshi: { kind: "cpi" } },
  { key: "core-cpi", topic: "inflation", title: "Core CPI, year on year", calendarKind: "cpi", polymarket: { seriesId: "11905" } },
  { key: "core-pce", topic: "inflation", title: "Core PCE, year on year", calendarKind: "pce", polymarket: { seriesId: "12062" } },
  // Jobs and growth
  { key: "payrolls", topic: "jobs", title: "Jobs added (nonfarm payrolls)", calendarKind: "jobs", polymarket: { seriesId: "10028" }, kalshi: { kind: "jobs" } },
  { key: "unemployment", topic: "jobs", title: "Unemployment rate", calendarKind: "jobs", polymarket: { seriesId: "10044" } },
  { key: "gdp", topic: "growth", title: "US GDP growth, next quarter print", calendarKind: "gdp", polymarket: { seriesId: "10076" } },
  // Crypto price targets: the crowd's own touch odds
  { key: "sol-week", topic: "crypto-targets", title: "SOL this week", underlying: "SOL", polymarket: { seriesId: "10170" } },
  { key: "btc-week", topic: "crypto-targets", title: "BTC this week", underlying: "BTC", polymarket: { seriesId: "10151" } },
  { key: "eth-week", topic: "crypto-targets", title: "ETH this week", underlying: "ETH", polymarket: { seriesId: "10152" } },
  { key: "sol-month", topic: "crypto-targets", title: "SOL this month", underlying: "SOL", polymarket: { seriesId: "10032" } },
  { key: "btc-month", topic: "crypto-targets", title: "BTC this month", underlying: "BTC", polymarket: { seriesId: "10016" }, hyperliquid: { template: "priceTouch", underlying: "BTC" } },
  { key: "eth-month", topic: "crypto-targets", title: "ETH this month", underlying: "ETH", polymarket: { seriesId: "10017" } },
  // Earnings on Phoenix equity perps
  { key: "avgo-eps", topic: "earnings", title: "Broadcom beats EPS estimate", calendarKind: "earnings", underlying: "AVGO", polymarket: { seriesId: "11225" } },
  // Politics
  { key: "shutdown", topic: "politics", title: "US government shutdown", polymarket: { slug: "government-shutdown-by" } },
  // Sports: no Phoenix market, but prediction traders hold these outcome tokens
  { key: "nfl", topic: "sports", title: "NFL this week", polymarket: { games: { tagId: "450", take: 16 } }, hyperliquid: { template: "sportsContestWinner", competition: "NFL" } },
];

export function catalogEntry(key: string): CatalogEntry | undefined {
  return CATALOG.find((e) => e.key === key);
}
