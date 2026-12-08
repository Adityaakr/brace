/**
 * Everything one event page shows, for any calendar row (a Fed decision, a
 * token unlock, an earnings print, an NFL Sunday), not only the five US
 * prints the receipts loop scores:
 *
 *  - the row itself, resolved from the calendar by its id or its slate id;
 *  - the crowd's odds and a week of their history (Jupiter, Polymarket,
 *    Hyperliquid; never Kalshi, whose terms bar public display);
 *  - every Phoenix market it moves, with the typical release move and the
 *    isolated liq odds at 5x, 10x, 20x and the market max;
 *  - real open interest at risk (venue scan or pre-release snapshot);
 *  - the signed-in trader's own positions through it.
 */
import { cacheLife, cacheTag } from "next/cache";
import { classifySymbol } from "@/config/models";
import { rowFromEvent, rowMoves, type CalendarRow } from "@/lib/calendar";
import { cachedCalendar } from "@/lib/calendar/cached";
import type { CrowdMarket } from "@/lib/crowd";
import { computeLiqOdds } from "@/lib/odds";
import { getAccount, type MarketInfo } from "@/lib/phoenix";
import type { BoardAggregate } from "@/lib/receipts/model";
import { toPositionOdds, toViewPosition } from "./adapt";
import { getMarketsView, sharedMarkets as getMarkets, type MarketRow } from "./catalog";
import { crowdFor, crowdHistory, crowdSeries, type CrowdSeries } from "./crowd";
import { getEvent, getEventBoard, getEventDef, hasReceipt } from "./data";
import {
  consensusRead,
  crowdRead,
  historyRead,
  leadOutcome,
  meaning,
  venueRead,
  type ConsensusRead,
  type CrowdRead,
  type HistoryRead,
  type PerpLine,
  type VenueRead,
} from "./eventinsight";
import { defForRow, movedMarkets, oddsAt, riskThrough, typicalMove } from "./eventrisk";
import { toSlateEvent } from "./events";
import type { EventExposure, Position, SlateEvent } from "./model";

const DAY = 86_400_000;

export interface ImpactLine {
  symbol: string;
  name: string;
  logoUri?: string;
  color?: string;
  assetClass: MarketRow["assetClass"];
  mark: number | null;
  change24h: number | null;
  oiUsd: number;
  maxLeverage: number;
  /** 1σ release move, fraction. */
  move: number;
  /** Worst-side isolated liq odds at each computed leverage. */
  odds: { leverage: number; p: number }[];
  /** Worst-side odds at 20x (or the market max when lower). */
  odds20: number;
  /** Highest leverage under 1% liq odds, worst side. */
  safe: number;
}

export interface EventPage {
  row: CalendarRow;
  /** The liq-odds slate event when the engine models this row (its outcomes, its receipt). */
  slate: SlateEvent | null;
  crowd: CrowdMarket | null;
  series: CrowdSeries[];
  impact: ImpactLine[];
  marketsMoved: number;
  oiMoved: number;
  board: { board: BoardAggregate; at: number; source: "venue" | "snapshot" } | null;
  receipt: boolean;
  /** Other rows the same day, for the rail. */
  sameDay: CalendarRow[];
  /** The crowd's leader with its 24 h move and week (from the series above). */
  crowdRead: CrowdRead | null;
  cons: ConsensusRead | null;
  /** How the same release moved BTC, ETH and SOL before; null: not enough history. */
  hist: HistoryRead | null;
  /** The board as the shared parts read it (where the modeled liquidations sit). */
  venue: VenueRead | null;
  /** One plain sentence from the numbers, at 20x. */
  meaning: string;
}

/** An impact line as the shared analysis reads it (worst-side odds on both sides). */
function toPerp(l: ImpactLine): PerpLine {
  return {
    symbol: l.symbol,
    name: l.name,
    assetClass: l.assetClass,
    move: l.move,
    oiUsd: l.oiUsd,
    maxLeverage: l.maxLeverage,
    ladder: l.odds.map((o) => ({ leverage: o.leverage, long: o.p, short: o.p })),
    safe: l.safe,
  };
}

/** Find a row by its calendar id or its slate id; slate events missing from the calendar are built from their definition. */
export async function resolveRow(slug: string, now: number): Promise<{ row: CalendarRow; rows: CalendarRow[] } | null> {
  const rows = await cachedCalendar({ from: now - 45 * DAY, to: now + 120 * DAY }).catch(() => [] as CalendarRow[]);
  const hit = rows.find((r) => r.id === slug) ?? rows.find((r) => r.eventId === slug);
  if (hit) return { row: hit, rows };
  const def = await getEventDef(slug);
  return def ? { row: rowFromEvent(def), rows } : null;
}

export function impactLines(row: CalendarRow, markets: MarketRow[], info: Map<string, MarketInfo>): ImpactLine[] {
  return (
    movedMarkets(row, markets)
      .map((m): ImpactLine | null => {
        const move = typicalMove(row, m.symbol, m.assetClass);
        const mi = info.get(m.symbol);
        if (!mi || move <= 0) return null;
        const risk = riskThrough(row, mi);
        const o20 = oddsAt(risk, Math.min(20, m.maxLeverage));
        return {
          symbol: m.symbol,
          name: m.name,
          ...(m.logoUri ? { logoUri: m.logoUri } : {}),
          ...(m.color ? { color: m.color } : {}),
          assetClass: m.assetClass,
          mark: m.mark,
          change24h: m.change24h,
          oiUsd: m.oiUsd,
          maxLeverage: m.maxLeverage,
          move,
          odds: risk.odds.map((x) => ({ leverage: x.leverage, p: Math.max(x.long, x.short) })),
          odds20: Math.max(o20.long, o20.short),
          safe: Math.min(risk.safeLeverage.long, risk.safeLeverage.short),
        };
      })
      .filter((x): x is ImpactLine => x !== null)
      // Dollars a typical move shakes first: open interest × the 1σ move.
      .sort((a, b) => b.oiUsd * b.move - a.oiUsd * a.move)
  );
}

/** Title and time for metadata and OG images: cached, so metadata needs no request-time read. */
export async function eventHeadline(slug: string): Promise<{ title: string; at: number } | null> {
  "use cache";
  cacheLife({ stale: 300, revalidate: 900, expire: 86_400 });
  cacheTag("calendar");
  const found = await resolveRow(slug, Date.now()).catch(() => null);
  return found ? { title: found.row.title, at: found.row.at } : null;
}

export async function getEventPage(slug: string, now: number): Promise<EventPage | null> {
  const found = await resolveRow(slug, now);
  if (!found) return null;
  const { row, rows } = found;
  const slateId = row.eventId ?? (await getEventDef(row.id))?.id ?? null;
  const [slate, view, info, crowd, board, receipt] = await Promise.all([
    slateId ? getEvent(slateId) : Promise.resolve(null),
    getMarketsView(now).catch(() => null),
    getMarkets().catch(() => new Map<string, MarketInfo>()),
    row.crowdKey ? crowdFor(row.crowdKey) : Promise.resolve(null),
    slateId ? getEventBoard(slateId) : Promise.resolve(null),
    slateId && row.at < now ? hasReceipt(slateId) : Promise.resolve(false),
  ]);
  const markets = view?.rows ?? [];
  const moved = movedMarkets(row, markets);
  const day = new Date(row.at).toISOString().slice(0, 10);
  const series = crowd ? await crowdSeries(crowd, 4) : [];
  const impact = impactLines(row, markets, info);
  // The read follows the market's lead outcome (the question's side of a binary market, else the favourite):
  // its history is in the chart's series when it is a top outcome, else one more cached read.
  const lead = crowd ? leadOutcome(crowd) : null;
  const leadPoints = !lead ? [] : (series.find((x) => x.label === lead.label)?.points ?? ((crowd!.source === "polymarket" || crowd!.source === "jupiter") && lead.ref ? await crowdHistory(lead.ref) : []));
  const cr = crowd ? crowdRead(crowd, leadPoints) : null;
  // Once released, the series' market has moved on to the next one: the read leaves the crowd out.
  const released = (row.endAt ?? row.at) + 3600_000 < now;
  const cons = consensusRead(row);
  const hist = historyRead(row);
  return {
    row,
    slate,
    crowd,
    series,
    impact,
    marketsMoved: moved.length,
    oiMoved: moved.reduce((a, m) => a + m.oiUsd, 0),
    board,
    receipt,
    sameDay: rows.filter((r) => r.id !== row.id && new Date(r.at).toISOString().slice(0, 10) === day && r.impact !== "low").slice(0, 6),
    crowdRead: cr,
    cons,
    hist,
    venue: venueRead(board),
    meaning: meaning({ crowd: released ? null : cr, cons, hist, perps: impact.slice(0, 4).map(toPerp), lev: 20 }),
  };
}

/**
 * A trader's positions through one row: every position it moves, quoted by
 * the same engine as the slate (isolated or cross distance, touch odds over
 * the release window). One account read, cached 15 s per wallet.
 */
export async function bookThrough(row: CalendarRow, address: string): Promise<{ positions: Position[]; exposure: EventExposure; equity: number } | null> {
  const account = await getAccount(address).catch(() => null);
  if (!account) return null;
  const def = defForRow(row);
  const quoted = account.positions.filter((p) => rowMoves(row, p.symbol)).map((p) => ({ p, q: computeLiqOdds(p, def, { assetClass: classifySymbol(p.symbol) }) }));
  const odds = quoted.map(({ p, q }) => toPositionOdds(q, p)).sort((a, b) => b.withEvent - a.withEvent);
  return {
    positions: quoted.map(({ p, q }) => toViewPosition(p, q)),
    exposure: {
      event: toSlateEvent(
        def,
        quoted.map(({ p }) => p.symbol),
      ),
      odds,
      maxOdds: odds[0]?.withEvent ?? 0,
      status: odds.length ? "exposed" : "clear",
    },
    equity: account.totalEquity,
  };
}
