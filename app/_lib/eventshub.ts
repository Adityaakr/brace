/**
 * The Events hub: every calendar row from yesterday to 60 days out, with
 * what each does to Phoenix and the analysis behind it.
 *
 * Every row gets the markets it moves (top four by open interest × typical
 * move) with their liq-odds ladder at 5x/10x/20x/max, so the page can price
 * any leverage without another read; the engine is memoised per (market,
 * row), so this is CPU the first view pays once. Network reads are bounded
 * by distance: rows in the next two weeks also get the crowd's odds and the
 * leader's week of history (one cached read per catalog key, shared by every
 * visitor) and the signed-in trader's worst odds through them. The venue
 * scan is one memoised store read for the whole page.
 */
import { classifySymbol } from "@/config/models";
import { rowMoves, type CalendarCategory, type CalendarRow } from "@/lib/calendar";
import { cachedCalendar } from "@/lib/calendar/cached";
import type { CrowdMarket } from "@/lib/crowd";
import type { PricePoint } from "@/lib/crowd/polymarket";
import { computeLiqOdds } from "@/lib/odds";
import { getAccount, getMarkets, type MarketInfo } from "@/lib/phoenix";
import type { Account } from "@/lib/types";
import type { VenueRisk } from "@/lib/phoenix/venue";
import { getMarketsView, type MarketRow } from "./catalog";
import { crowdFor, crowdHistory } from "./crowd";
import { getVenueScan } from "./data";
import { defForRow } from "./eventrisk";
import {
  consensusRead,
  crowdRead,
  historyRead,
  leaderRef,
  perpLines,
  venueRead,
  warmPerps,
  weekStrip,
  type ConsensusRead,
  type CrowdRead,
  type DayCell,
  type HistoryRead,
  type PerpLine,
  type VenueRead,
} from "./eventinsight";

const DAY = 86_400_000;
const NEAR = 14 * DAY;

export const HUB_FILTERS = [
  { k: "all", label: "All", cats: null },
  { k: "macro", label: "Macro", cats: ["inflation", "jobs-growth", "supply"] },
  { k: "rates", label: "Rates", cats: ["rates"] },
  { k: "earnings", label: "Earnings", cats: ["earnings"] },
  { k: "crypto", label: "Crypto", cats: ["crypto"] },
  { k: "commodities", label: "Commodities", cats: ["commodities"] },
  { k: "politics", label: "Politics", cats: ["politics"] },
  { k: "sports", label: "Sports", cats: ["sports"] },
  { k: "hours", label: "Market hours", cats: ["hours"] },
] as const satisfies readonly { k: string; label: string; cats: readonly CalendarCategory[] | null }[];
export type HubFilter = (typeof HUB_FILTERS)[number]["k"];

export interface HubRow {
  row: CalendarRow;
  /** The markets it shakes most (open interest × typical move), with their liq-odds ladders. */
  perps: PerpLine[];
  marketsMoved: number;
  /** Open interest of every market it moves. */
  oiMoved: number;
  /** The crowd's odds and how they moved (next two weeks only). */
  crowd: CrowdRead | null;
  cons: ConsensusRead | null;
  /** How the same kind of release moved BTC, ETH and SOL before (null: not enough history). */
  hist: HistoryRead | null;
  /** Real Phoenix positions riding into it, from the venue scan (the US prints it covers). */
  venue: VenueRead | null;
  /** The signed-in trader's worst liq odds through it, and how many positions it touches. */
  mine: { odds: number; positions: number } | null;
}

export interface Hub {
  rows: HubRow[];
  counts: Record<HubFilter, number>;
  /** High-impact rows in the next 7 days. */
  highThisWeek: number;
  /** Rows in the next 14 days that move the trader's book. */
  touchingBook: number;
  /** The next fourteen New York days with their load. */
  week: DayCell[];
}

export function filterOf(k: string | undefined): HubFilter {
  return HUB_FILTERS.some((f) => f.k === k) ? (k as HubFilter) : "all";
}

export function inFilter(row: CalendarRow, k: HubFilter): boolean {
  const f = HUB_FILTERS.find((x) => x.k === k)!;
  return !f.cats || (f.cats as readonly string[]).includes(row.category);
}

export interface HubInputs {
  rows: CalendarRow[];
  markets: MarketRow[];
  info: Map<string, MarketInfo>;
  /** Crowd market and its leader's history, per catalog key (near rows only). */
  crowds: Map<string, { m: CrowdMarket; history: PricePoint[] } | null>;
  venue: VenueRisk | null;
  account: Account | null;
}

/** Pure: the hub from its inputs (bench and tests run this on fixtures). */
export function buildHub(now: number, x: HubInputs): Hub {
  const near = (r: CalendarRow) => r.at - now < NEAR;
  const scan = new Map((x.venue?.events ?? []).map((e) => [e.event.id, e]));
  const crowdMemo = new Map<string, CrowdRead | null>();
  const out: HubRow[] = x.rows.map((row) => {
    const { lines, moved, oiUsd } = perpLines(row, x.markets, x.info);
    let crowd: CrowdRead | null = null;
    if (row.crowdKey && near(row)) {
      if (!crowdMemo.has(row.crowdKey)) {
        const c = x.crowds.get(row.crowdKey);
        crowdMemo.set(row.crowdKey, c ? crowdRead(c.m, c.history) : null);
      }
      crowd = crowdMemo.get(row.crowdKey)!;
    }
    const v = scan.get(row.eventId ?? row.id);
    let mine: HubRow["mine"] = null;
    if (x.account && near(row) && row.at > now - 3600_000) {
      const hit = x.account.positions.filter((p) => rowMoves(row, p.symbol));
      if (hit.length) {
        const def = defForRow(row);
        const worst = Math.max(...hit.map((p) => computeLiqOdds(p, def, { assetClass: classifySymbol(p.symbol) }).withEvent));
        mine = { odds: worst, positions: hit.length };
      }
    }
    return {
      row,
      perps: lines,
      marketsMoved: moved,
      oiMoved: oiUsd,
      crowd,
      cons: consensusRead(row),
      hist: historyRead(row),
      venue: v && v.event.releaseAt > now - 3600_000 ? venueRead({ board: v.board, at: x.venue!.scannedAt, source: "venue" }) : null,
      mine,
    };
  });

  const counts = Object.fromEntries(
    HUB_FILTERS.map((f) => [f.k, f.cats ? x.rows.filter((r) => (f.cats as readonly string[]).includes(r.category)).length : x.rows.length]),
  ) as Record<HubFilter, number>;
  return {
    rows: out,
    counts,
    highThisWeek: x.rows.filter((r) => r.impact === "high" && r.at > now && r.at - now < 7 * DAY).length,
    touchingBook: out.filter((r) => r.mine).length,
    week: weekStrip(
      x.rows.filter((r) => r.at >= now - 12 * 3600_000),
      now,
    ),
  };
}

/** The cached inputs every hub read shares (calendar 5 min, markets 15 s, venue scan 30 s memo). */
async function hubInputs(now: number) {
  return Promise.all([
    cachedCalendar({ from: now - DAY, to: now + 60 * DAY }).catch(() => [] as CalendarRow[]),
    getMarketsView(now).catch(() => null),
    getMarkets().catch(() => new Map<string, MarketInfo>()),
    getVenueScan(now).catch(() => null),
  ] as const);
}

/** One crowd read per catalog key, then the leader's history (both cached across visitors). */
async function crowdsFor(keys: string[]): Promise<HubInputs["crowds"]> {
  return new Map(
    await Promise.all(
      keys.map(async (k) => {
        const m = await crowdFor(k);
        if (!m) return [k, null] as const;
        const ref = leaderRef(m);
        return [k, { m, history: ref ? await crowdHistory(ref) : [] }] as const;
      }),
    ),
  );
}

export async function getHub(now: number, book: string | null): Promise<Hub> {
  const [[rows, view, info, venue], account] = await Promise.all([hubInputs(now), book ? getAccount(book).catch(() => null) : Promise.resolve(null)]);
  const crowds = await crowdsFor([...new Set(rows.filter((r) => r.at - now < NEAR && r.crowdKey).map((r) => r.crowdKey!))]);
  const markets = view?.rows ?? [];
  await warmPerps(rows, markets, info);
  return buildHub(now, { rows, markets, info, crowds, venue, account });
}

/**
 * One row of the hub, for the analysis a calendar row opens into: the same
 * cached inputs as the page, one crowd read, and only this row's engine
 * calls (already memoised by the page view that showed it).
 */
export async function getHubRow(id: string, now: number): Promise<HubRow | null> {
  const [rows, view, info, venue] = await hubInputs(now);
  const row = rows.find((r) => r.id === id);
  if (!row) return null;
  const crowds = row.crowdKey && row.at - now < NEAR ? await crowdsFor([row.crowdKey]) : new Map();
  return buildHub(now, { rows: [row], markets: view?.rows ?? [], info, crowds, venue, account: null }).rows[0] ?? null;
}
