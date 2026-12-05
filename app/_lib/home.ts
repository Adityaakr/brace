/**
 * The home page's data, in one place: the next high-impact events with the
 * crowd's odds and history, what each does to the markets it moves, the
 * venue's movers and the markets most at risk into their next print, and the
 * calendar strip. Every input is cached upstream (markets 15 s, calendar
 * 5 min, crowd 60 s, history 5 min); this module only joins and ranks.
 */
import type { CalendarRow } from "@/lib/calendar";
import { cachedCalendar } from "@/lib/calendar/cached";
import type { CrowdMarket, CrowdSource } from "@/lib/crowd";
import { getMarkets, type MarketInfo } from "@/lib/phoenix";
import { getMarketsView, type MarketRow } from "./catalog";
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
import { movedMarkets, oddsAt, riskThrough, typicalMove } from "./eventrisk";
import { eventHref } from "./links";

export interface MoveLine {
  symbol: string;
  name: string;
  logoUri?: string;
  mark: number | null;
  /** 1σ release-minute move, as a fraction. */
  move: number;
  /** Isolated liq odds through the event at 20x (or the market max), worst side. */
  odds20: number;
  oiUsd: number;
}

export interface HeroEvent {
  row: CalendarRow;
  href: string;
  crowd: CrowdMarket | null;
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
  /** Crowd odds for the strip; stale means the source is failing and the number is old. */
  crowdTicker: { key: string; title: string; headline: string; source: CrowdSource; url: string; stale: boolean }[];
}

const DAY = 86_400_000;
const TICKER_KEYS = ["fed", "cpi", "payrolls", "core-pce", "boe", "ecb", "boj", "btc-week", "sol-week", "eth-week", "shutdown"];

function lines(row: CalendarRow, markets: MarketRow[], info: Map<string, MarketInfo>, n = 4): MoveLine[] {
  // Rank by dollars a typical move shakes: open interest × the 1σ release move.
  return movedMarkets(row, markets)
    .map((m) => ({ m, w: m.oiUsd * typicalMove(row, m.symbol, m.assetClass) }))
    .sort((a, b) => b.w - a.w)
    .slice(0, n)
    .map(({ m }) => {
      const mi = info.get(m.symbol);
      const risk = mi ? riskThrough(row, mi) : null;
      const o = risk ? oddsAt(risk, Math.min(20, m.maxLeverage)) : null;
      return {
        symbol: m.symbol,
        name: m.name,
        logoUri: m.logoUri,
        mark: m.mark,
        move: typicalMove(row, m.symbol, m.assetClass),
        odds20: o ? Math.max(o.long, o.short) : 0,
        oiUsd: m.oiUsd,
      };
    })
    .filter((l) => l.move > 0);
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
  const [view, info, rows] = await Promise.all([
    getMarketsView(now).catch(() => null),
    getMarkets().catch(() => new Map<string, MarketInfo>()),
    cachedCalendar({ from: now - 2 * 3600_000, to: now + 21 * DAY }).catch(() => [] as CalendarRow[]),
  ]);
  const markets = view?.rows ?? [];

  const heroRows = pickHeroes(rows, now, 6);
  const crowds = await Promise.all(heroRows.map((r) => (r.crowdKey ? crowdFor(r.crowdKey) : Promise.resolve(null))));
  const series = await Promise.all(crowds.map((c) => (c ? crowdSeries(c) : Promise.resolve([]))));
  const heroes: HeroEvent[] = heroRows.map((row, i) => {
    const moved = movedMarkets(row, markets);
    return {
      row,
      href: eventHref(row),
      crowd: crowds[i] ?? null,
      series: series[i] ?? [],
      moves: lines(row, markets, info),
      marketsMoved: moved.length,
      oiMoved: moved.reduce((a, m) => a + m.oiUsd, 0),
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
  const crowdTicker = tickerCrowds
    .map((c, i) => (c && c.headline ? { key: TICKER_KEYS[i]!, title: c.title, headline: c.headline, source: c.source, url: c.url, stale: !!c.stale } : null))
    .filter((x): x is NonNullable<typeof x> => x !== null);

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
