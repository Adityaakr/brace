/**
 * The Predictions section: every question the crowd prices on the events that
 * move Phoenix perps, one card per question with each venue's price side by
 * side, joined to what Brace adds: the calendar event it resolves on, the
 * perps that event moves, and the liq odds through it.
 *
 * Every input is cached upstream (crowd board 60 s across visitors, calendar
 * 5 min, markets 15 s, engine results memoised per market and event), so this
 * module only groups, joins and trims. `buildPredictions` is pure and tested.
 */
import type { CalendarRow, Impact } from "@/lib/calendar";
import { cachedCalendar } from "@/lib/calendar/cached";
import { cachedCrowdBoard } from "@/lib/crowd/cached";
import type { CrowdBoard, CrowdMarket, CrowdShape, CrowdSource, CrowdSourceStatus, CrowdTopic } from "@/lib/crowd";
import type { MarketInfo } from "@/lib/phoenix";
import { getMarketsView, sharedMarkets as getMarkets, type MarketRow } from "./catalog";
import { leadOutcome, leaderRef, perpLines, type PerpLine } from "./eventinsight";
import { movedMarkets, oddsAt, riskThrough, typicalMove } from "./eventrisk";
import { eventHref } from "./links";
import { fmtDayEt } from "./format";
import { etDayKey } from "./week";

const DAY = 86_400_000;

export interface PredOutcome {
  label: string;
  prob: number;
  /** The venue's outcome token, for its price history (Polymarket keeps one). */
  ref?: string;
}

/** One venue's price for the question. */
export interface PredVenue {
  source: CrowdSource;
  headline: string;
  url: string;
  volumeUsd: number | null;
  /** Traded in the last 24 hours and resting on the book, USD, when the venue reports them. */
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  stale: boolean;
}

/** A Phoenix perp the question's event moves, with Brace's numbers through it. */
export interface PredMarket {
  symbol: string;
  logoUri?: string;
  mark: number | null;
  /** 1σ release-minute move, fraction. */
  move: number;
  /** Worst-side isolated liq odds at 20x (or the market max) through the event. */
  odds20: number;
  /** Highest leverage under 1% liq odds through it, worst side. */
  safe: number;
}

export interface PredCard {
  id: string;
  key: string;
  topic: CrowdTopic;
  title: string;
  shape: CrowdShape;
  /** The deepest venue (by volume traded); its outcomes are the bars. */
  lead: PredVenue;
  /** The same question on other venues. */
  others: PredVenue[];
  outcomes: PredOutcome[];
  closesAt: number | null;
  /** The side the question is read by: the favourite, or a yes/no question's own side. */
  favorite: PredOutcome | null;
  /** That side's outcome token, for its 24 h change and week line (Polymarket only). */
  historyRef: string | null;
  /** The lead venue's rules (first paragraph) and named resolution source. */
  rules: string | null;
  resolutionSource: string | null;
  /** The calendar event the question resolves on. */
  event: { id: string; href: string; title: string; short: string; at: number; impact: Impact } | null;
  /** Perps it moves, biggest dollar shake first (at most three), and how many in all. */
  markets: PredMarket[];
  marketsMoved: number;
  /** Price-target questions: the Phoenix perp of the underlying. */
  underlying: { symbol: string; mark: number | null } | null;
}

export interface PredSection {
  topic: CrowdTopic;
  label: string;
  cards: PredCard[];
}

export interface PredictionsView {
  asOf: number;
  sections: PredSection[];
  sources: CrowdSourceStatus[];
  /** Questions shown, venues answering, lifetime and 24 h volume across the shown venues. */
  totals: { questions: number; venues: number; volumeUsd: number; volume24hUsd: number };
  /** The soonest question that resolves on a high-impact event, for the page's lead card. */
  next: PredCard | null;
  /** The lead card's event: the perps it moves with their full liq-odds ladder (5x, 10x, 20x, max). */
  nextPerps: { lines: PerpLine[]; moved: number; oiUsd: number } | null;
}

/** Sports boards list every game of the week; a dozen is plenty next to the macro questions. */
const SPORTS_MAX = 12;
const OUTCOMES_MAX = 6;

/** The bars to draw: most likely first for exclusive outcomes, strikes in order for touch ladders. */
export function outcomesOf(m: CrowdMarket, mark: number | null = null): PredOutcome[] {
  const live = m.outcomes.filter((o) => !o.settled);
  if (m.shape === "touch") {
    // Strikes nearest the current price carry the information; far strikes sit at 0% or 100%.
    const ref = mark ?? 0;
    return [...live]
      .filter((o) => o.prob >= 0.01 && o.prob <= 0.99)
      .sort((a, b) => (ref ? Math.abs((a.strike ?? 0) - ref) - Math.abs((b.strike ?? 0) - ref) : b.prob - a.prob))
      .slice(0, OUTCOMES_MAX)
      .sort((a, b) => (b.strike ?? 0) - (a.strike ?? 0))
      .map((o) => ({ label: o.label, prob: o.prob }));
  }
  if (isLadder(m)) {
    // "Above 50k", "Above 75k", …: the strikes near even odds say where the crowd's median sits; the rest read 0% or 100%.
    const keep = new Set([...live].sort((a, b) => Math.abs(a.prob - 0.5) - Math.abs(b.prob - 0.5)).slice(0, OUTCOMES_MAX).map((o) => o.ref));
    return live.filter((o) => keep.has(o.ref)).map((o) => ({ label: o.label, prob: o.prob }));
  }
  if (m.shape === "buckets") {
    // Keep the venue's own order (ranges read low to high), but only the likely ones.
    const top = new Set([...live].sort((a, b) => b.prob - a.prob).slice(0, OUTCOMES_MAX).map((o) => o.ref));
    return live.filter((o) => top.has(o.ref)).map((o) => ({ label: o.label, prob: o.prob }));
  }
  return [...live]
    .sort((a, b) => b.prob - a.prob)
    .slice(0, OUTCOMES_MAX)
    .map((o) => ({ label: o.label, prob: o.prob }));
}

/** A strike ladder of independent yes/no questions (Kalshi's "Above 100k jobs" family). */
export function isLadder(m: Pick<CrowdMarket, "shape" | "outcomes">): boolean {
  return m.shape === "binary" && m.outcomes.length > 3;
}

/**
 * Venues for one question, best first: a shape that reads at a glance
 * (exclusive outcomes, ranges, a matchup, a touch ladder) before a strike
 * ladder, then the deepest book. A venue that reports no volume (Hyperliquid
 * HIP-4) sorts last among its kind.
 */
export function rankVenues<T extends Pick<CrowdMarket, "shape" | "outcomes" | "volumeUsd">>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => Number(isLadder(a)) - Number(isLadder(b)) || (b.volumeUsd ?? -1) - (a.volumeUsd ?? -1));
}

/**
 * How far a question's close sits from a calendar row's release window, in ms: 0 inside a
 * multi-day row (an NFL week), else the gap to its nearest edge. A question with no close date
 * resolves on whichever row it is joined to.
 */
export function closeGap(row: Pick<CalendarRow, "at" | "endAt">, closesAt: number | null): number {
  if (closesAt === null) return 0;
  const end = row.endAt ?? row.at;
  return closesAt < row.at ? row.at - closesAt : closesAt > end ? closesAt - end : 0;
}

/** A question resolves on a release when it closes within three days of it. */
export const RESOLVE_WINDOW = 3 * DAY;

/** The row among `rows` passing `match` whose release window is nearest the question's close, if within three days. */
export function nearestRow(rows: readonly CalendarRow[], closesAt: number | null, match: (r: CalendarRow) => boolean): CalendarRow | null {
  let best: CalendarRow | null = null;
  let gap = Infinity;
  for (const r of rows) {
    if (!match(r)) continue;
    const g = closeGap(r, closesAt);
    if (g <= RESOLVE_WINDOW && g < gap) {
      best = r;
      gap = g;
    }
  }
  return best;
}

/** Outcome tokens back onto the bars, so the lead card can chart them (Polymarket only keeps history). */
function withRefs(outs: PredOutcome[], m: CrowdMarket): PredOutcome[] {
  const byLabel = new Map(m.outcomes.map((o) => [o.label, o.ref]));
  return outs.map((o) => {
    const ref = byLabel.get(o.label);
    return ref ? { ...o, ref } : o;
  });
}

const venue = (m: CrowdMarket): PredVenue => ({
  source: m.source,
  headline: m.headline,
  url: m.url,
  volumeUsd: m.volumeUsd,
  volume24hUsd: m.volume24hUsd ?? null,
  liquidityUsd: m.liquidityUsd ?? null,
  stale: !!m.stale,
});

/** Same question across venues: by catalog key, and by matchup title for sports (one card per game). */
function groupKey(m: CrowdMarket): string {
  return m.shape === "matchup" ? `${m.key}|${m.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}` : m.key;
}

export interface PredictionInputs {
  board: CrowdBoard;
  rows: CalendarRow[];
  markets: MarketRow[];
  info: Map<string, MarketInfo>;
  now: number;
}

/** The view from its inputs. Pure: no I/O, so the joins are unit-tested on fixtures. */
export function buildPredictions({ board, rows, markets, info, now }: PredictionInputs): PredictionsView {
  const bySymbol = new Map(markets.map((m) => [m.symbol, m]));
  // The calendar row a question resolves on: the row carrying its crowd key, else a row of its
  // calendar kind (core CPI resolves on the CPI print). Either way it is the row whose release is
  // nearest the question's close, within three days, so "GDP, next quarter" never lands on this
  // month's revision and Monday night's game stays in its own NFL week.
  const live = rows.filter((r) => (r.endAt ?? r.at) >= now - 2 * 3600_000);
  // A question with no close date can't be placed, so it only joins a release still to come.
  const rowFor = (m: CrowdMarket): CalendarRow | null => {
    const pool = m.closesAt === null ? live.filter((r) => (r.endAt ?? r.at) > now) : live;
    return (
      nearestRow(pool, m.closesAt, (r) => r.crowdKey === m.key) ??
      (m.calendarKind
        ? nearestRow(pool, m.closesAt, (r) => r.kind === m.calendarKind && (r.kind !== "earnings" || (!!m.underlying && r.moves.symbols.includes(m.underlying))))
        : null)
    );
  };

  const moved = (row: CalendarRow): { list: PredMarket[]; count: number } => {
    const all = movedMarkets(row, markets);
    const list = all
      .map((m) => ({ m, move: typicalMove(row, m.symbol, m.assetClass) }))
      .filter((x) => x.move > 0)
      .sort((a, b) => b.m.oiUsd * b.move - a.m.oiUsd * a.move)
      .slice(0, 3)
      .map(({ m, move }): PredMarket => {
        const mi = info.get(m.symbol);
        const risk = mi ? riskThrough(row, mi) : null;
        const o = risk ? oddsAt(risk, Math.min(20, m.maxLeverage)) : null;
        return {
          symbol: m.symbol,
          ...(m.logoUri ? { logoUri: m.logoUri } : {}),
          mark: m.mark,
          move,
          odds20: o ? Math.max(o.long, o.short) : 0,
          safe: risk ? Math.min(risk.safeLeverage.long, risk.safeLeverage.short) : 0,
        };
      });
    return { list, count: all.length };
  };

  const sections: PredSection[] = [];
  const rowOf = new Map<PredCard, CalendarRow>();
  for (const sec of board.sections) {
    const groups = new Map<string, CrowdMarket[]>();
    for (const m of sec.markets) {
      if (m.closesAt !== null && m.closesAt < now - 3600_000) continue;
      const k = groupKey(m);
      groups.set(k, [...(groups.get(k) ?? []), m]);
    }
    const cards: PredCard[] = [];
    for (const [k, list] of groups) {
      const sorted = rankVenues(list);
      const lead = sorted[0]!;
      const row = rowFor(lead);
      const u = lead.underlying ? bySymbol.get(lead.underlying) ?? null : null;
      const mv = row ? moved(row) : null;
      const fav = leadOutcome(lead);
      const card: PredCard = {
        // An element id: sports group keys carry the matchup title.
        id: k.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
        key: lead.key,
        topic: sec.topic,
        title: lead.title,
        shape: lead.shape,
        lead: venue(lead),
        others: sorted.slice(1).map(venue),
        outcomes: lead.source === "polymarket" || lead.source === "jupiter" ? withRefs(outcomesOf(lead, u?.mark ?? null), lead) : outcomesOf(lead, u?.mark ?? null),
        favorite: fav ? { label: fav.label, prob: fav.prob } : null,
        historyRef: leaderRef(lead),
        rules: lead.rules ?? null,
        resolutionSource: lead.resolutionSource ?? null,
        closesAt: lead.closesAt,
        event: row ? { id: row.id, href: eventHref(row), title: row.title, short: row.short, at: row.at, impact: row.impact } : null,
        markets: mv?.list ?? [],
        marketsMoved: mv?.count ?? 0,
        underlying: u ? { symbol: u.symbol, mark: u.mark } : null,
      };
      if (row) rowOf.set(card, row);
      cards.push(card);
    }
    // Soonest to resolve first; sports keep only the next dozen games.
    cards.sort((a, b) => (a.closesAt ?? Infinity) - (b.closesAt ?? Infinity));
    const shown = sec.topic === "sports" ? cards.slice(0, SPORTS_MAX) : cards;
    if (shown.length) sections.push({ topic: sec.topic, label: sec.label, cards: shown });
  }

  const all = sections.flatMap((s) => s.cards);
  // Totals over the questions shown (sports trimmed to the next dozen).
  let volumeUsd = 0;
  let volume24hUsd = 0;
  const venues = new Set<CrowdSource>();
  for (const c of all)
    for (const v of [c.lead, ...c.others]) {
      venues.add(v.source);
      volumeUsd += v.volumeUsd ?? 0;
      volume24hUsd += v.volume24hUsd ?? 0;
    }
  const next =
    all
      .filter((c) => c.event && c.event.impact === "high" && c.event.at > now - 30 * 60_000)
      .sort((a, b) => a.event!.at - b.event!.at || (b.lead.volumeUsd ?? 0) - (a.lead.volumeUsd ?? 0))[0] ?? null;

  const nextRow = next ? rowOf.get(next) : undefined;
  return {
    asOf: board.asOf,
    sections,
    sources: board.sources,
    totals: { questions: all.length, venues: venues.size, volumeUsd, volume24hUsd },
    next,
    nextPerps: nextRow ? perpLines(nextRow, markets, info, 6) : null,
  };
}

export interface ResolveGroup {
  /** The shared resolve time, epoch ms. */
  at: number;
  /** "Today", "Tomorrow", or the ET weekday and date. */
  day: string;
  cards: PredCard[];
  /** More questions at the same time, not listed. */
  more: number;
}

/**
 * The questions resolving next, grouped by the minute they resolve: a Sunday
 * slate of games that all kick off at 1 PM reads as one time with one
 * countdown, not ten identical ones. Each time lists at most `perGroup`
 * questions (most traded first) and counts the rest, so the times after it
 * still show; `limit` caps the questions listed in all.
 */
export function resolveGroups(
  cards: readonly PredCard[],
  now: number,
  { skip, limit = 8, perGroup = 3 }: { skip?: string; limit?: number; perGroup?: number } = {},
): ResolveGroup[] {
  const soon = cards
    .filter((c) => c.closesAt !== null && c.closesAt > now && c.id !== skip)
    .sort((a, b) => a.closesAt! - b.closesAt! || (b.lead.volumeUsd ?? 0) - (a.lead.volumeUsd ?? 0));
  const today = etDayKey(now);
  const tomorrow = etDayKey(now + DAY);
  const groups: { at: number; all: PredCard[] }[] = [];
  for (const c of soon) {
    const at = Math.floor(c.closesAt! / 60_000) * 60_000;
    const g = groups.at(-1);
    if (g && g.at === at) g.all.push(c);
    else groups.push({ at, all: [c] });
  }
  const out: ResolveGroup[] = [];
  let left = limit;
  for (const g of groups) {
    if (left <= 0) break;
    const shown = [...g.all].sort((a, b) => (b.lead.volumeUsd ?? 0) - (a.lead.volumeUsd ?? 0)).slice(0, Math.min(perGroup, left));
    left -= shown.length;
    const k = etDayKey(g.at);
    const day = k === today ? "Today" : k === tomorrow ? "Tomorrow" : fmtDayEt(new Date(g.at).toISOString());
    out.push({ at: g.at, day, cards: shown, more: g.all.length - shown.length });
  }
  return out;
}

export async function getPredictions(now: number): Promise<PredictionsView | null> {
  const [board, rows, view, info] = await Promise.all([
    cachedCrowdBoard().catch(() => null),
    cachedCalendar({ from: now - 2 * 3600_000, to: now + 45 * DAY }).catch(() => [] as CalendarRow[]),
    getMarketsView(now).catch(() => null),
    getMarkets().catch(() => new Map<string, MarketInfo>()),
  ]);
  if (!board) return null;
  return buildPredictions({ board, rows, markets: view?.rows ?? [], info, now });
}
