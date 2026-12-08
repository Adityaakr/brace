/**
 * The terminal's event deck: Brace's own layer over the Phoenix market, shown
 * above the market strip. For one market it lists the scheduled events that
 * move it in the next two weeks, and for each one:
 *  - the typical release-minute jump for this market (the jump the odds engine uses),
 *  - the highest leverage that keeps liq odds through it under 1%,
 *  - what the prediction markets price for it, every venue side by side,
 *  - how the crowd's lead outcome moved in the last day, and its week as a spark,
 *  - the Phoenix open interest in this market riding into it, and the part of
 *    it above the at-risk line (the venue scan, real positions),
 * plus the crowd's price-target ladder for the underlying (SOL, BTC, ETH).
 * The browser prices the ticket's own leverage through each event with the
 * same engine (lib/odds), so the deck follows the slider without a request.
 *
 * Server-only (import types only from client code). Inputs are all cached
 * upstream: the crowd board 60 s across visitors, the calendar 5 min, the
 * markets 10 min, the crowd's price history 5 min, the stored venue scan 30 s memo (read only: a
 * trade view never starts a scan),
 * engine results memoised per (market, event). `buildDeck` is pure and
 * unit-tested.
 */
import { classifySymbol, jumpSdFor } from "@/config/models";
import { CATEGORY_LABEL, rowMoves, type CalendarRow, type Impact } from "@/lib/calendar";
import { cachedCalendar } from "@/lib/calendar/cached";
import { cachedCrowdBoard } from "@/lib/crowd/cached";
import type { CrowdBoard, CrowdMarket, CrowdSource } from "@/lib/crowd";
import type { PricePoint } from "@/lib/crowd/polymarket";
import type { MarketInfo } from "@/lib/phoenix";
import { sharedMarkets as getMarkets } from "../../_lib/catalog";
import type { VenueRisk } from "@/lib/phoenix/venue";
import type { AssetClass, EventDef } from "@/lib/types";
import { world } from "@/lib/world/client";
import { worldEventUrl } from "@/lib/world/config";
import { worldEventFor } from "@/lib/world/events";
import type { WorldEvent } from "@/lib/world/types";
import { crowdHistory } from "../../_lib/crowd";
import { storedVenueScan } from "../../_lib/data";
import { dayChange, leaderRef, leadOutcome, thin } from "../../_lib/eventinsight";
import { defForRow, riskThrough } from "../../_lib/eventrisk";
import { eventHref } from "../../_lib/links";
import { closeGap, outcomesOf, rankVenues, RESOLVE_WINDOW, type PredOutcome } from "../../_lib/predictions";

const DAY = 86_400_000;
/** Two weeks of events: far enough to see the next Fed and CPI, short enough to stay one glance. */
export const DECK_HORIZON = 14 * DAY;
const MAX_EVENTS = 8;
/** A release stays on the deck for its window (an hour) after it prints. */
const LIVE_AFTER = 60 * 60_000;
/** Points in the crowd spark: a week of hourly prices thinned to a 30-point line (it ships in the HTML). */
const SPARK_POINTS = 30;
/** The longest the deck waits on the crowd's price history; past it the deck renders without the 24 h move. */
const HISTORY_BUDGET_MS = 1200;

export interface DeckVenue {
  source: CrowdSource;
  headline: string;
  url: string;
}

export interface DeckCrowd extends DeckVenue {
  title: string;
  volumeUsd: number | null;
  stale: boolean;
  closesAt: number | null;
  outcomes: PredOutcome[];
  /** The same question on the other venues. */
  others: DeckVenue[];
  /** The outcome the 24 h move and the spark follow: the favourite, or a binary question's own side. */
  lead: string;
  /** The lead's change over the last day, in probability (0.021 = 2.1 pts); null without a day of history. */
  change24h: number | null;
  /** The lead's price over the last week, oldest first; null when the venue keeps no history (only Polymarket does). */
  spark: number[] | null;
}

/**
 * World's own market on the event (the Fed: WXFEDTARGET-26DEC): the one crowd
 * price a trader can also trade, from the event page's World ticket. Live from
 * World's API on the server; null without a World market, a key, or an answer
 * within the deck's budget.
 */
export interface DeckWorld {
  ticker: string;
  url: string;
  title: string;
  /** Active brackets, likeliest first, with World's mid. */
  outcomes: { label: string; prob: number }[];
  openInterestUsd: number;
}

/** Real Phoenix open interest in this market riding into the event, from the venue scan. */
export interface DeckVenueRisk {
  oiUsd: number;
  positions: number;
  /** The part whose liq odds through the release exceed `threshold`. */
  atRiskUsd: number;
  threshold: number;
  /** Modeled USD liquidated through the release, and through a quiet hour. */
  expectedLiqUsd: number;
  expectedLiqUsdQuiet: number;
}

export interface DeckEvent {
  id: string;
  href: string;
  short: string;
  title: string;
  at: number;
  timeKnown: boolean;
  impact: Impact;
  category: string;
  consensus?: string;
  prior?: string;
  note?: string;
  source: { name: string; url: string };
  /** The engine's event, for pricing the ticket's leverage in the browser. */
  def: EventDef;
  /** 1σ release-minute jump for this market, fraction (the engine's own input). */
  jumpSd: number;
  /** Highest leverage under 1% isolated liq odds through it, per side. */
  safe: { long: number; short: number };
  crowd: DeckCrowd | null;
  world: DeckWorld | null;
  /** This market's positions through it, when the last venue scan quoted the event; null otherwise. */
  venue: DeckVenueRisk | null;
}

export interface DeckTouch {
  title: string;
  source: CrowdSource;
  url: string;
  closesAt: number | null;
  volumeUsd: number | null;
  /** Strikes nearest the price, highest first. */
  levels: { strike: number; direction: "up" | "down"; prob: number }[];
}

export interface Deck {
  symbol: string;
  assetClass: AssetClass;
  events: DeckEvent[];
  touch: DeckTouch | null;
  /** When the crowd board was read (epoch ms), null when no venue answered. */
  crowdAt: number | null;
  /** When the venue scan behind `DeckEvent.venue` ran (epoch ms), null without one. */
  venueAt: number | null;
  now: number;
}

function crowdOf(list: CrowdMarket[], histories: ReadonlyMap<string, PricePoint[]> | undefined): DeckCrowd | null {
  if (!list.length) return null;
  const sorted = rankVenues(list);
  const lead = sorted[0]!;
  const ref = leaderRef(lead);
  const hist = (ref && histories?.get(ref)) || [];
  return {
    source: lead.source,
    headline: lead.headline,
    url: lead.url,
    title: lead.title,
    volumeUsd: lead.volumeUsd,
    stale: !!lead.stale,
    closesAt: lead.closesAt,
    outcomes: outcomesOf(lead).slice(0, 4),
    others: sorted.slice(1, 3).map((m) => ({ source: m.source, headline: m.headline, url: m.url })),
    lead: leadOutcome(lead)?.label ?? "",
    change24h: dayChange(hist),
    spark: hist.length > 1 ? thin(hist, SPARK_POINTS) : null,
  };
}

export interface DeckInputs {
  symbol: string;
  info: MarketInfo;
  rows: CalendarRow[];
  board: CrowdBoard | null;
  mark: number | null;
  now: number;
  /** The crowd leaders' price history by outcome token (see `deckHistoryRefs`); absent or partial is fine. */
  histories?: ReadonlyMap<string, PricePoint[]>;
  /** The last venue-wide scan, null when none exists. */
  venue?: VenueRisk | null;
  /** World's events by Brace event id (see `loadDeck`); absent or partial is fine. */
  worldEvents?: ReadonlyMap<string, WorldEvent>;
}

type Picked = { row: CalendarRow; crowd: CrowdMarket[] };

/** The rows the deck shows and, per row, the crowd questions that resolve on it. Pure. */
function pick({ symbol, rows, board, now }: Pick<DeckInputs, "symbol" | "rows" | "board" | "now">): Picked[] {
  const byKey = new Map<string, CrowdMarket[]>();
  for (const sec of board?.sections ?? []) for (const m of sec.markets) byKey.set(m.key, [...(byKey.get(m.key) ?? []), m]);
  return rows
    .filter((r) => r.at > now - LIVE_AFTER && r.at <= now + DECK_HORIZON && r.impact !== "low" && rowMoves(r, symbol))
    .slice(0, MAX_EVENTS)
    .map((row) => {
      // Only questions that resolve on this release: a venue's "fed" series rolls to the next meeting
      // once this one closes, and a rule-made GDP row must not show the next quarter's question. A
      // question with no close date can't be placed, so it only pairs with a release still to come.
      const resolvesHere = (m: CrowdMarket) => (m.closesAt === null ? row.at > now : m.closesAt > now - LIVE_AFTER && closeGap(row, m.closesAt) <= RESOLVE_WINDOW);
      return { row, crowd: row.crowdKey ? (byKey.get(row.crowdKey) ?? []).filter(resolvesHere) : [] };
    });
}

/** The outcome tokens whose history the deck's crowd lines follow: one per event with a Polymarket lead, deduplicated. Pure. */
export function deckHistoryRefs(inputs: Pick<DeckInputs, "symbol" | "rows" | "board" | "now">): string[] {
  const refs = new Set<string>();
  for (const { crowd } of pick(inputs)) {
    const ref = crowd.length ? leaderRef(rankVenues(crowd)[0]!) : null;
    if (ref) refs.add(ref);
  }
  return [...refs];
}

/** This market's line in the venue scan for one event, or null when the scan did not quote it (or holds no position in it). */
function venueOf(scan: VenueRisk | null | undefined, row: CalendarRow, symbol: string, now: number): DeckVenueRisk | null {
  const v = scan?.events.find((e) => e.event.id === (row.eventId ?? row.id));
  if (!v || v.event.releaseAt <= now - LIVE_AFTER) return null;
  const s = v.board.bySymbol.find((x) => x.symbol === symbol);
  if (!s || s.positions <= 0) return null;
  return {
    oiUsd: s.oiUsd,
    positions: s.positions,
    atRiskUsd: s.atRiskUsd,
    threshold: v.board.threshold,
    expectedLiqUsd: s.expectedLiqUsd,
    expectedLiqUsdQuiet: s.expectedLiqUsdQuiet,
  };
}

/** The deck from its inputs. Pure. */
export function buildDeck({ symbol, info, rows, board, mark, now, histories, venue: scan, worldEvents }: DeckInputs): Deck {
  const assetClass = info.assetClass ?? classifySymbol(symbol);

  const events: DeckEvent[] = pick({ symbol, rows, board, now }).map(({ row, crowd: list }) => {
    const def = defForRow(row);
    const risk = riskThrough(row, { ...info, assetClass });
    const crowd = crowdOf(list, histories);
    const venue = venueOf(scan, row, symbol, now);
    return {
      id: row.id,
      href: eventHref(row),
      short: row.short,
      title: row.title,
      at: row.at,
      timeKnown: row.timeKnown,
      impact: row.impact,
      category: CATEGORY_LABEL[row.category],
      ...(row.consensus ? { consensus: row.consensus } : {}),
      ...(row.prior ? { prior: row.prior } : {}),
      ...(row.note ? { note: row.note } : {}),
      source: row.source,
      def,
      jumpSd: jumpSdFor(symbol, assetClass, def.kind, def.symbol),
      safe: { long: risk.safeLeverage.long, short: risk.safeLeverage.short },
      crowd,
      world: worldOf(worldEvents?.get(row.id)),
      venue,
    };
  });

  // The crowd's price-target ladder for this underlying, soonest expiry first.
  const ladders = (board?.sections ?? [])
    .flatMap((s) => s.markets)
    .filter((m) => m.shape === "touch" && m.underlying === symbol && (m.closesAt === null || m.closesAt > now))
    .sort((a, b) => (a.closesAt ?? Infinity) - (b.closesAt ?? Infinity));
  const ladder = ladders[0] ?? null;
  const levels = ladder
    ? ladder.outcomes
        .filter((o) => !o.settled && o.strike !== undefined && o.direction && o.prob >= 0.01 && o.prob <= 0.99)
        .sort((a, b) => (mark ? Math.abs(a.strike! - mark) - Math.abs(b.strike! - mark) : b.prob - a.prob))
        .slice(0, 6)
        .sort((a, b) => b.strike! - a.strike!)
        .map((o) => ({ strike: o.strike!, direction: o.direction!, prob: o.prob }))
    : [];

  return {
    symbol,
    assetClass,
    events,
    touch: ladder && levels.length ? { title: ladder.title, source: ladder.source, url: ladder.url, closesAt: ladder.closesAt, volumeUsd: ladder.volumeUsd, levels } : null,
    // The board keeps its timestamp when every venue fails; with no market at all, nothing answered.
    crowdAt: board && board.sections.some((s) => s.markets.length) ? board.asOf : null,
    venueAt: events.some((e) => e.venue) ? scan!.scannedAt : null,
    now,
  };
}

/** The deck, or null if building it throws: the deck is extra, and must never take the terminal down with it. */
export function deckOrNull(inputs: DeckInputs): Deck | null {
  try {
    return buildDeck(inputs);
  } catch (err) {
    console.error("[deck] build failed", inputs.symbol, err);
    return null;
  }
}

export type DeckSources = Omit<DeckInputs, "mark">;

/**
 * The deck's inputs for one market, or null for an unknown symbol. Never
 * throws (a failing source drops its part), so the page can start it before
 * the terminal's own data and await it later.
 */
export async function loadDeck(symbol: string, now: number): Promise<DeckSources | null> {
  const [markets, rows, board, venue] = await Promise.all([
    getMarkets().catch(() => null),
    cachedCalendar({ from: now - 2 * 3600_000, to: now + DECK_HORIZON }).catch(() => [] as CalendarRow[]),
    cachedCrowdBoard().catch(() => null),
    storedVenueScan().catch(() => null),
  ]);
  const info = markets?.get(symbol);
  if (!info) return null;
  // The leaders' history (cached 5 min across visitors), within a budget: the 24 h move is extra,
  // and a slow Polymarket must not hold the deck back.
  const refs = deckHistoryRefs({ symbol, rows, board, now });
  const histories = new Map<string, PricePoint[]>();
  const [worldEvents] = await Promise.all([
    worldEventsFor(rows, now),
    ...refs.map(async (ref) => {
      const pts = await within(crowdHistory(ref), HISTORY_BUDGET_MS);
      if (pts?.length) histories.set(ref, pts);
    }),
  ]);
  return { symbol, info, rows, board, now, histories, venue, worldEvents };
}

function worldOf(ev: WorldEvent | undefined): DeckWorld | null {
  if (!ev) return null;
  const outcomes = ev.markets
    .filter((m) => (m.status === "active" || m.status === "") && m.prob !== null)
    .map((m) => ({ label: m.label, prob: m.prob! }))
    .sort((a, b) => b.prob - a.prob)
    .slice(0, 4);
  if (!outcomes.length) return null;
  return { ticker: ev.ticker, url: worldEventUrl(ev.ticker), title: ev.title, outcomes, openInterestUsd: ev.openInterestUsd };
}

/** World's own market on each deck event World lists one for, within the history budget. */
async function worldEventsFor(rows: CalendarRow[], now: number): Promise<Map<string, WorldEvent>> {
  const out = new Map<string, WorldEvent>();
  const c = world();
  if (!c.configured) return out;
  const wanted = rows.filter((r) => r.at > now - LIVE_AFTER && r.at < now + DECK_HORIZON).flatMap((r) => {
    const link = worldEventFor(r.id);
    return link ? [{ id: r.id, ticker: link.ticker }] : [];
  });
  await Promise.all(
    wanted.map(async ({ id, ticker }) => {
      const ev = await within(c.event(ticker).catch(() => null), HISTORY_BUDGET_MS);
      if (ev) out.set(id, ev);
    }),
  );
  return out;
}

/** The promise's value if it settles within `ms`, else null. The promise must not reject. */
function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), ms)));
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

