/**
 * The home page's data, in one place: the next high-impact events with the
 * crowd's odds and history, what each does to the markets it moves, the
 * venue's movers and the markets most at risk into their next print, and the
 * calendar strip. Every input is cached upstream (markets 15 s, calendar
 * 5 min, crowd 60 s, history 5 min); this module only joins and ranks.
 */
import type { CalendarRow } from "@/lib/calendar";
import { cachedCalendar } from "@/lib/calendar/cached";
import type { CrowdMarket } from "@/lib/crowd";
import { SOURCE_LABEL } from "@/lib/crowd/types";
import type { MarketInfo } from "@/lib/phoenix";
import { boardCardFor, worldBoard, type BoardCard } from "@/lib/world/board";
import { world } from "@/lib/world/client";
import type { WorldEvent } from "@/lib/world/types";
import { mergeTicker, TICKER_CATEGORIES, worldTickerItems, worldUnavailable, type TickerItem } from "@/lib/world/ticker";
import { getMarketsView, sharedMarkets as getMarkets, type MarketRow } from "./catalog";
import { crowdFor, crowdHistory, crowdSeries, type CrowdSeries } from "./crowd";
import { getVenueScan } from "./data";
import {
  consensusRead,
  crowdRead,
  historyRead,
  leaderRef,
  meaning,
  perpLines,
  venueRead,
  type ConsensusRead,
  type CrowdRead,
  type HistoryRead,
  type PerpLine,
  type VenueRead,
} from "./eventinsight";
import { oddsAt } from "./eventrisk";
import { eventHref } from "./links";

/** A market the event moves, with its liq-odds ladder (5x / 10x / 20x / max) from the engine. */
export interface MoveLine extends PerpLine {
  mark: number | null;
}

export interface HeroEvent {
  row: CalendarRow;
  href: string;
  crowd: CrowdMarket | null;
  /** World's market on the same question (the Fed's meeting): it leads where shown, the crowd venue's figure reads as "also priced on". */
  world: BoardCard | null;
  series: CrowdSeries[];
  moves: MoveLine[];
  /** How many Phoenix markets it moves, and their open interest. */
  marketsMoved: number;
  oiMoved: number;
}

export interface AtRisk {
  row: MarketRow;
  event: { id: string; title: string; at: number };
  /** Worst-side isolated liq odds at 20x (or max) through the next event. */
  odds20: number;
  /** Highest leverage under 1% liq odds through it (worst side). */
  safe: number;
}

export interface HomeData {
  now: number;
  markets: MarketRow[];
  statsAt: number | null;
  heroes: HeroEvent[];
  movers: MarketRow[];
  atRisk: AtRisk[];
  watch: MarketRow[];
  calendar: CalendarRow[];
  /**
   * The "What the crowd expects" strip: World's live markets first (Brace trades
   * them), then the odds data (Jupiter, Polymarket, Hyperliquid) for questions
   * World does not list. Stale means the source is failing: the strip says so.
   */
  crowdTicker: TickerItem[];
}

const DAY = 86_400_000;
/** How long the page waits for World's listings; past it the strip says World is unavailable (the read still fills the cache). */
const WORLD_WAIT_MS = 2_500;

/**
 * World's live economics, crypto and finance markets as strip items (30 s
 * cache per instance, the three categories in parallel). Nothing when World
 * is not configured here; one "Source unavailable" line when it is but none
 * of the three listings answers in time. A category that fails is left out.
 */
export async function worldTicker(now: number): Promise<TickerItem[]> {
  return (await worldReads(now)).items;
}

/** The strip's items and the category listings they came from (null when World is off or silent), from one read. */
async function worldReads(now: number): Promise<{ items: TickerItem[]; events: { category: string; events: WorldEvent[] }[] | null }> {
  const w = world();
  if (!w.configured) return { items: [], events: null };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reads = Promise.all(TICKER_CATEGORIES.map(async (category) => ({ category, events: await w.categoryEvents(category).catch(() => null) })));
  const got = await Promise.race([reads, new Promise<null>((r) => (timer = setTimeout(() => r(null), WORLD_WAIT_MS)))]).finally(() => clearTimeout(timer));
  const ok = (got ?? []).filter((g): g is { category: (typeof TICKER_CATEGORIES)[number]; events: NonNullable<typeof g.events> } => g.events !== null);
  if (!ok.length) return { items: [worldUnavailable()], events: null };
  return { items: worldTickerItems(ok, now), events: ok };
}

/** World's card for a calendar row, when World lists the same question resolving within three days of it. */
function worldFor(row: CalendarRow, events: { category: string; events: WorldEvent[] }[] | null, now: number): BoardCard | null {
  if (!events || !row.crowdKey) return null;
  const card = boardCardFor(worldBoard(events, now), row.crowdKey);
  return card && (card.closesAt === null || Math.abs(card.closesAt - row.at) <= 3 * DAY) ? card : null;
}
const TICKER_KEYS = ["fed", "cpi", "payrolls", "core-pce", "boe", "ecb", "boj", "btc-week", "sol-week", "eth-week", "shutdown"];

/**
 * The markets a row moves most (top `n` by open interest × the 1σ release move), each with the
 * engine's ladder so the hero's leverage toggle needs no further compute, plus the count and
 * open interest of every market it moves. One pass over the markets.
 */
export function moveLines(row: CalendarRow, markets: MarketRow[], info: Map<string, MarketInfo>, mark: Map<string, number | null>, n = 4) {
  const { lines, moved, oiUsd } = perpLines(row, markets, info, n);
  return { moves: lines.map((l): MoveLine => ({ ...l, mark: mark.get(l.symbol) ?? null })), moved, oiUsd };
}

/** Next high-impact rows: one per kind, soonest first, so the carousel is not four CPIs. */
function pickHeroes(rows: CalendarRow[], now: number, n: number): CalendarRow[] {
  const seen = new Set<string>();
  const out: CalendarRow[] = [];
  for (const r of rows) {
    if (r.impact !== "high" || r.at < now - 30 * 60_000) continue;
    const k = r.kind === "earnings" ? `e:${r.moves.symbols[0]}` : r.kind;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
    if (out.length >= n) break;
  }
  return out;
}

export async function getHome(now: number): Promise<HomeData> {
  const [view, info, rows, worldRead] = await Promise.all([
    getMarketsView(now).catch(() => null),
    getMarkets().catch(() => new Map<string, MarketInfo>()),
    cachedCalendar({ from: now - 2 * 3600_000, to: now + 21 * DAY }).catch(() => [] as CalendarRow[]),
    worldReads(now).catch(() => ({ items: [] as TickerItem[], events: null })),
  ]);
  const worldItems = worldRead.items;
  const markets = view?.rows ?? [];

  const heroRows = pickHeroes(rows, now, 6);
  const crowds = await Promise.all(heroRows.map((r) => (r.crowdKey ? crowdFor(r.crowdKey) : Promise.resolve(null))));
  const series = await Promise.all(crowds.map((c) => (c ? crowdSeries(c) : Promise.resolve([]))));
  const marks = new Map(markets.map((m) => [m.symbol, m.mark]));
  const heroes: HeroEvent[] = heroRows.map((row, i) => {
    const { moves, moved, oiUsd } = moveLines(row, markets, info, marks);
    return {
      row,
      href: eventHref(row),
      crowd: crowds[i] ?? null,
      world: worldFor(row, worldRead.events, now),
      series: series[i] ?? [],
      moves,
      marketsMoved: moved,
      oiMoved: oiUsd,
    };
  });

  const liquid = markets.filter((m) => m.volume24hUsd > 250_000 && m.change24h !== null);
  const movers = [...liquid].sort((a, b) => Math.abs(b.change24h!) - Math.abs(a.change24h!)).slice(0, 5);

  const atRisk: AtRisk[] = markets
    .filter((m) => m.eventRisk && m.nextEvent && m.oiUsd > 0)
    .map((m) => {
      const o = oddsAt(m.eventRisk!, Math.min(20, m.maxLeverage));
      return {
        row: m,
        event: { id: m.nextEvent!.id, title: m.nextEvent!.title, at: m.nextEvent!.releaseAt },
        odds20: Math.max(o.long, o.short),
        safe: Math.min(m.eventRisk!.safeLeverage.long, m.eventRisk!.safeLeverage.short),
      };
    })
    // Rank by open interest exposed: odds × OI, so a big market with real risk leads.
    .sort((a, b) => b.odds20 * b.row.oiUsd - a.odds20 * a.row.oiUsd)
    .slice(0, 5);

  // Markets to watch: the biggest market for each upcoming release first (so the row is not eight
  // markets waiting on the same print), then the biggest markets with any release inside a week.
  const upcoming = markets.filter((m) => m.nextEvent && m.nextEvent.releaseAt > now - 3600_000 && m.nextEvent.releaseAt - now < 7 * DAY);
  const firstPerEvent = new Map<string, MarketRow>();
  for (const m of upcoming) if (!firstPerEvent.has(m.nextEvent!.id)) firstPerEvent.set(m.nextEvent!.id, m);
  const watch = [...new Map([...firstPerEvent.values(), ...upcoming, ...markets].map((m) => [m.symbol, m])).values()].slice(0, 8);

  const tickerCrowds = await Promise.all(TICKER_KEYS.map((k) => crowdFor(k)));
  const others = tickerCrowds
    .map((c, i): TickerItem | null =>
      c && c.headline
        ? { key: TICKER_KEYS[i]!, title: c.title, headline: c.headline, source: c.source, label: SOURCE_LABEL[c.source], url: c.url, stale: !!c.stale, closesAt: c.closesAt, topic: TICKER_KEYS[i] }
        : null,
    )
    .filter((x): x is TickerItem => x !== null);
  const crowdTicker = mergeTicker(worldItems, others);

  return {
    now,
    markets,
    statsAt: view?.statsAt ?? null,
    heroes,
    movers,
    atRisk,
    watch,
    calendar: rows.filter((r) => r.at >= now - 2 * 3600_000 && r.at < now + 8 * DAY && r.impact !== "low"),
    crowdTicker,
  };
}

export interface BandEvent {
  row: CalendarRow;
  href: string;
  /** The crowd's odds, the leader's move over a day and its week. */
  crowd: CrowdRead | null;
  cons: ConsensusRead | null;
  /** How the same release moved BTC, ETH and SOL before; null when the study does not cover it. */
  hist: HistoryRead | null;
  /** Real Phoenix positions riding into it (venue scan). */
  venue: VenueRead | null;
  /** The markets it shakes most, with their liq-odds ladders. */
  perps: PerpLine[];
  marketsMoved: number;
  oiMoved: number;
  /** One plain sentence from the numbers above, at 20x. */
  meaning: string;
}

/**
 * The next high-impact events (one per kind) for a strip above a list of
 * markets, with the analysis each card shows: the crowd and its 24 h move,
 * forecasts against the last print, past reactions, real open interest
 * riding into it and the perps it shakes most at 20x. Same cached inputs as
 * the home page, plus one leader-history read per card (cached 5 min) and
 * the memoised venue scan.
 */
export async function getEventBand(now: number, n = 4): Promise<BandEvent[]> {
  const [view, info, rows, scan] = await Promise.all([
    getMarketsView(now).catch(() => null),
    getMarkets().catch(() => new Map<string, MarketInfo>()),
    cachedCalendar({ from: now - 2 * 3600_000, to: now + 21 * DAY }).catch(() => [] as CalendarRow[]),
    getVenueScan(now).catch(() => null),
  ]);
  const markets = view?.rows ?? [];
  const picked = pickHeroes(rows, now, n);
  const crowds = await Promise.all(
    picked.map(async (r) => {
      const m = r.crowdKey ? await crowdFor(r.crowdKey) : null;
      if (!m) return null;
      const ref = leaderRef(m);
      return crowdRead(m, ref ? await crowdHistory(ref) : []);
    }),
  );
  return picked.map((row, i) => {
    const { lines, moved, oiUsd } = perpLines(row, markets, info, 3);
    const crowd = crowds[i] ?? null;
    const cons = consensusRead(row);
    const hist = historyRead(row);
    const v = scan?.events.find((e) => e.event.id === (row.eventId ?? row.id));
    return {
      row,
      href: eventHref(row),
      crowd,
      cons,
      hist,
      venue: v ? venueRead({ board: v.board, at: scan!.scannedAt, source: "venue" }) : null,
      perps: lines,
      marketsMoved: moved,
      oiMoved: oiUsd,
      meaning: meaning({ crowd, cons, hist, perps: lines, lev: 20 }),
    };
  });
}
