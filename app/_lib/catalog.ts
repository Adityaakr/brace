/**
 * Market-wide data for the Markets, Today and landing screens: every Phoenix
 * perp with live stats, and the Kalshi prediction board. Like data.ts, this is
 * the UI's door to provider code for these screens; pages render the shapes
 * below and never see wire payloads.
 */
import { cacheLife, cacheTag } from "next/cache";
import { getPredictionBoard, GROUP_LABEL, type BoardEvent, type BoardGroup } from "@/lib/markets/kalshi/board";
import { kalshiPublicDisplay } from "@/lib/crowd/config";
import { calendarEvents, eventMoves } from "@/lib/events";
import { getHourBars, getMarketBoard, getMarkets, HISTORY_DAYS, moveAfter, type HourBar, type MarketInfo } from "@/lib/phoenix";
import type { AssetClass, EventKind, MarketBoardRow } from "@/lib/types";

export interface MarketRow {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  logoUri?: string;
  color?: string;
  maxLeverage: number;
  /** Maintenance margin rate at small size. */
  maintenanceRate: number;
  takerFee: number;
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

/** The next report date (ET) from Phoenix metadata, through its own day, within 30 days. */
function nextEarnings(dates: { date: string; time?: string }[] | undefined, now: number) {
  if (!dates?.length) return undefined;
  const today = new Date(now - 5 * 3600_000).toISOString().slice(0, 10);
  const horizon = new Date(now + 30 * 86_400_000).toISOString().slice(0, 10);
  return dates.filter((d) => d.date >= today && d.date <= horizon).sort((a, b) => a.date.localeCompare(b.date))[0];
}

/**
 * Every active Phoenix market with live price, 24h change, open interest,
 * volume, funding, the next release that moves it and the liq odds through it
 * (lib/phoenix/board.ts), sorted by open interest.
 */
export async function getMarketsView(now: number): Promise<MarketsView> {
  const shared = await sharedMarketsView().catch(() => null);
  // The shared view is at most a few seconds behind; a much older one (an idle region) is rebuilt here.
  if (shared && Math.abs(now - shared.builtAt) < 120_000) return shared.view;
  return buildMarketsView(now);
}

/**
 * One markets view per region, shared by every instance through Vercel's
 * runtime cache: a cold instance answers from it instead of fetching 245 KB
 * of Phoenix markets and stats and pricing ~115 markets' event risk before its
 * first paint (2-6 s on the live deploy). Rebuilt in the background every 15 s.
 */
async function sharedMarketsView(): Promise<{ view: MarketsView; builtAt: number }> {
  "use cache: remote";
  cacheLife({ stale: 15, revalidate: 15, expire: 300 });
  cacheTag("markets-view");
  const builtAt = Date.now();
  return { view: await buildMarketsView(builtAt), builtAt };
}

async function buildMarketsView(now: number): Promise<MarketsView> {
  const [board, markets] = await Promise.all([getMarketBoard({ now }), getMarkets()]);
  const rows: MarketRow[] = board.rows.map((r) => ({
    symbol: r.symbol,
    name: r.name,
    assetClass: r.assetClass,
    logoUri: r.logoUri,
    color: r.displayColor,
    maxLeverage: r.maxLeverage,
    maintenanceRate: r.maintenanceRate,
    takerFee: r.takerFee,
    isolatedOnly: r.isolatedOnly,
    mark: r.stats?.markPrice ?? null,
    change24h: r.stats?.change24h ?? null,
    oiUsd: r.stats?.openInterestUsd ?? 0,
    volume24hUsd: r.stats?.volume24hUsd ?? 0,
    fundingApr: r.stats ? r.stats.fundingRateAnnual : null,
    nextEarnings: nextEarnings(markets.get(r.symbol)?.earningsDates, now),
    nextEvent: r.nextEvent,
    eventRisk: r.eventRisk,
  }));
  rows.sort((a, b) => b.oiUsd - a.oiUsd || a.symbol.localeCompare(b.symbol));
  const zero = () => ({ count: 0, oiUsd: 0, volume24hUsd: 0 });
  const totals = {
    all: zero(),
    crypto: zero(),
    equities: zero(),
    commodities: zero(),
    fx: zero(),
    other: zero(),
  };
  for (const r of rows) {
    for (const k of ["all", r.assetClass] as const) {
      totals[k].count++;
      totals[k].oiUsd += r.oiUsd;
      totals[k].volume24hUsd += r.volume24hUsd;
    }
  }
  return { rows, statsAt: board.statsAt, totals };
}

/**
 * Phoenix's market list (tiers, margins, earnings dates: it changes a few
 * times a day) shared by every instance through Vercel's runtime cache, so a
 * cold instance does not fetch and parse the 245 KB list before its first
 * paint. Falls back to the instance's own memo when the shared read fails.
 */
export async function sharedMarkets(): Promise<Map<string, MarketInfo>> {
  try {
    return await sharedMarketList();
  } catch {
    return getMarkets();
  }
}

async function sharedMarketList(): Promise<Map<string, MarketInfo>> {
  "use cache: remote";
  cacheLife({ stale: 300, revalidate: 600, expire: 7200 });
  cacheTag("phoenix-markets");
  return getMarkets();
}

export interface ChartEvent {
  id: string;
  kind: EventKind;
  label: string;
  title: string;
  at: number;
  /** Largest move in the hour after a past release, from the chart's own bars. */
  move: number | null;
}

export interface MarketDetail {
  row: MarketRow;
  bars: HourBar[] | null;
  /** Releases that move this market, from the chart's start through the next 30 days. */
  events: ChartEvent[];
}

/** One market's page: live row, 21 days of hourly mark, and every release that moves it. */
export async function getMarketDetail(symbol: string, now: number): Promise<MarketDetail | null> {
  const [view, markets, bars] = await Promise.all([getMarketsView(now), sharedMarkets(), getHourBars(symbol)]);
  const row = view.rows.find((r) => r.symbol === symbol);
  const info = markets.get(symbol);
  if (!row || !info) return null;
  const events = calendarEvents({
    from: now - HISTORY_DAYS * 86_400_000,
    to: now + 30 * 86_400_000,
    markets: [info],
  })
    .filter((e) => eventMoves(e, { symbol }, row.assetClass))
    .map((e) => ({
      id: e.id,
      kind: e.kind,
      label: e.kind === "earnings" ? "Earnings" : e.short,
      title: e.title,
      at: e.releaseAt,
      move: bars && e.releaseAt < now - 3600_000 ? moveAfter(bars, e.releaseAt) : null,
    }));
  return { row, bars, events };
}

export type { BoardEvent, BoardGroup };
export { GROUP_LABEL };

export interface PredictionsView {
  at: number;
  groups: { group: BoardGroup; label: string; events: BoardEvent[] }[];
  missing: string[];
}

/** Whether pages may show Kalshi prices (KALSHI_PUBLIC_DISPLAY). Pages use it to drop Kalshi panels, not to say "not answering". */
export const kalshiShown = (): boolean => kalshiPublicDisplay();

/** Every Kalshi price a page shows comes through here: null when Kalshi is hidden (no call is made) or has not answered. */
async function publicBoard() {
  return kalshiShown() ? getPredictionBoard() : null;
}

/** The Kalshi board grouped for display, or null when Kalshi is hidden or has not answered. */
export async function getPredictionsView(): Promise<PredictionsView | null> {
  const board = await publicBoard();
  if (!board) return null;
  const order: BoardGroup[] = ["rates", "inflation", "jobs", "crypto", "sports"];
  return {
    at: board.at,
    missing: board.missing,
    groups: order
      .map((g) => ({
        group: g,
        label: GROUP_LABEL[g],
        events: board.events.filter((e) => e.group === g),
      }))
      .filter((g) => g.events.length),
  };
}

/** The Fed's next decision as priced on Kalshi, for headline use. */
export async function getFedOdds(): Promise<BoardEvent | null> {
  const board = await publicBoard();
  return board?.events.find((e) => e.series === "KXFEDDECISION") ?? null;
}

/** Slate kinds → the Kalshi series that prices their outcome. */
export const SERIES_FOR: Partial<Record<EventKind, string>> = { fomc: "KXFEDDECISION", "fomc-presser": "KXFEDDECISION", jobs: "KXPAYROLLS", cpi: "KXCPI" };

/** What the prediction market prices for this kind of release, or null (hidden, unpriced or not answering). */
export async function getEventOdds(kind: EventKind): Promise<BoardEvent | null> {
  const series = SERIES_FOR[kind];
  if (!series) return null;
  const board = await publicBoard();
  return board?.events.find((e) => e.series === series) ?? null;
}
