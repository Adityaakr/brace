/**
 * Market-wide data for the Markets, Today and landing screens: every Phoenix
 * perp with live stats, and the Kalshi prediction board. Like data.ts, this is
 * the UI's door to provider code for these screens; pages render the shapes
 * below and never see wire payloads.
 */
import { getPredictionBoard, GROUP_LABEL, type BoardEvent, type BoardGroup } from "@/lib/markets/kalshi/board";
import { getMarketBoard } from "@/lib/phoenix";
import type { AssetClass, MarketBoardRow } from "@/lib/types";

export interface MarketRow {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  logoUri?: string;
  color?: string;
  maxLeverage: number;
  isolatedOnly: boolean;
  mark: number | null;
  change24h: number | null;
  oiUsd: number;
  volume24hUsd: number;
  fundingApr: number | null;
  /** Next earnings date (YYYY-MM-DD) within 30 days, equities only. */
  nextEarnings?: { date: string; time?: string };
  /** The next release that moves this market, and Brace's isolated liq odds through it. */
  nextEvent: MarketBoardRow["nextEvent"];
  eventRisk: MarketBoardRow["eventRisk"];
}

export interface MarketsView {
  rows: MarketRow[];
  /** Epoch ms of the live stats; null when only metadata was available. */
  statsAt: number | null;
  totals: Record<AssetClass | "all", { count: number; oiUsd: number; volume24hUsd: number }>;
}

export const CLASS_LABEL: Record<AssetClass, string> = {
  crypto: "Crypto",
  equities: "Equities",
  commodities: "Commodities",
  fx: "FX",
  other: "Other",
};

/**
 * Every active Phoenix market with live price, 24h change, open interest,
 * volume, funding, the next release that moves it and the liq odds through it
 * (lib/phoenix/board.ts), sorted by open interest.
 */
export async function getMarketsView(now: number): Promise<MarketsView> {
  const board = await getMarketBoard({ now });
  const rows: MarketRow[] = board.rows.map((r) => ({
    symbol: r.symbol,
    name: r.name,
    assetClass: r.assetClass,
    logoUri: r.logoUri,
    color: r.displayColor,
    maxLeverage: r.maxLeverage,
    isolatedOnly: r.isolatedOnly,
    mark: r.stats?.markPrice ?? null,
    change24h: r.stats?.change24h ?? null,
    oiUsd: r.stats?.openInterestUsd ?? 0,
    volume24hUsd: r.stats?.volume24hUsd ?? 0,
    fundingApr: r.stats ? r.stats.fundingRateAnnual : null,
    ...(r.nextEvent?.kind === "earnings" ? { nextEarnings: { date: new Date(r.nextEvent.releaseAt).toISOString().slice(0, 10) } } : {}),
    nextEvent: r.nextEvent,
    eventRisk: r.eventRisk,
  }));
  rows.sort((a, b) => b.oiUsd - a.oiUsd || a.symbol.localeCompare(b.symbol));
  const zero = () => ({ count: 0, oiUsd: 0, volume24hUsd: 0 });
  const totals = { all: zero(), crypto: zero(), equities: zero(), commodities: zero(), fx: zero(), other: zero() };
  for (const r of rows) {
    for (const k of ["all", r.assetClass] as const) {
      totals[k].count++;
      totals[k].oiUsd += r.oiUsd;
      totals[k].volume24hUsd += r.volume24hUsd;
    }
  }
  return { rows, statsAt: board.statsAt, totals };
}

export type { BoardEvent, BoardGroup };
export { GROUP_LABEL };

export interface PredictionsView {
  at: number;
  groups: { group: BoardGroup; label: string; events: BoardEvent[] }[];
  missing: string[];
}

/** The Kalshi board grouped for display, or null when Kalshi has not answered. */
export async function getPredictionsView(): Promise<PredictionsView | null> {
  const board = await getPredictionBoard();
  if (!board) return null;
  const order: BoardGroup[] = ["rates", "inflation", "jobs", "crypto", "sports"];
  return {
    at: board.at,
    missing: board.missing,
    groups: order
      .map((g) => ({ group: g, label: GROUP_LABEL[g], events: board.events.filter((e) => e.group === g) }))
      .filter((g) => g.events.length),
  };
}

/** The Fed's next decision as priced on Kalshi, for headline use. */
export async function getFedOdds(): Promise<BoardEvent | null> {
  const board = await getPredictionBoard();
  return board?.events.find((e) => e.series === "KXFEDDECISION") ?? null;
}
