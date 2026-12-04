/**
 * The terminal's event deck: Brace's own layer over the Phoenix market, shown
 * above the market strip. For one market it lists the scheduled events that
 * move it in the next two weeks, and for each one:
 *  - the typical release-minute jump for this market (the jump the odds engine uses),
 *  - the highest leverage that keeps liq odds through it under 1%,
 *  - what the prediction markets price for it, every venue side by side,
 * plus the crowd's price-target ladder for the underlying (SOL, BTC, ETH).
 * The browser prices the ticket's own leverage through each event with the
 * same engine (lib/odds), so the deck follows the slider without a request.
 *
 * Server-only (import types only from client code). Inputs are all cached
 * upstream: the crowd board 60 s across visitors, the calendar 5 min, the
 * markets 10 min, engine results memoised per (market, event). `buildDeck`
 * is pure and unit-tested.
 */
import { classifySymbol, jumpSdFor } from "@/config/models";
import { CATEGORY_LABEL, rowMoves, type CalendarRow, type Impact } from "@/lib/calendar";
import { cachedCalendar } from "@/lib/calendar/cached";
import { cachedCrowdBoard } from "@/lib/crowd/cached";
import type { CrowdBoard, CrowdMarket, CrowdSource } from "@/lib/crowd";
import { getMarkets, type MarketInfo } from "@/lib/phoenix";
import type { AssetClass, EventDef } from "@/lib/types";
import { defForRow, riskThrough } from "../../_lib/eventrisk";
import { eventHref } from "../../_lib/links";
import { closeGap, outcomesOf, rankVenues, RESOLVE_WINDOW, type PredOutcome } from "../../_lib/predictions";

const DAY = 86_400_000;
/** Two weeks of events: far enough to see the next Fed and CPI, short enough to stay one glance. */
export const DECK_HORIZON = 14 * DAY;
const MAX_EVENTS = 8;
/** A release stays on the deck for its window (an hour) after it prints. */
const LIVE_AFTER = 60 * 60_000;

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
  now: number;
}

function crowdOf(list: CrowdMarket[]): DeckCrowd | null {
  if (!list.length) return null;
  const sorted = rankVenues(list);
  const lead = sorted[0]!;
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
  };
}

export interface DeckInputs {
  symbol: string;
  info: MarketInfo;
  rows: CalendarRow[];
  board: CrowdBoard | null;
  mark: number | null;
  now: number;
}

/** The deck from its inputs. Pure. */
export function buildDeck({ symbol, info, rows, board, mark, now }: DeckInputs): Deck {
  const assetClass = info.assetClass ?? classifySymbol(symbol);
  const byKey = new Map<string, CrowdMarket[]>();
  for (const sec of board?.sections ?? []) for (const m of sec.markets) byKey.set(m.key, [...(byKey.get(m.key) ?? []), m]);

  const picked = rows.filter((r) => r.at > now - LIVE_AFTER && r.at <= now + DECK_HORIZON && r.impact !== "low" && rowMoves(r, symbol)).slice(0, MAX_EVENTS);

  const events: DeckEvent[] = picked.map((row) => {
    const def = defForRow(row);
    const risk = riskThrough(row, { ...info, assetClass });
    // Only questions that resolve on this release: a venue's "fed" series rolls to the next meeting
    // once this one closes, and a rule-made GDP row must not show the next quarter's question. A
    // question with no close date can't be placed, so it only pairs with a release still to come.
    const resolvesHere = (m: CrowdMarket) => (m.closesAt === null ? row.at > now : m.closesAt > now - LIVE_AFTER && closeGap(row, m.closesAt) <= RESOLVE_WINDOW);
    const crowd = row.crowdKey ? crowdOf((byKey.get(row.crowdKey) ?? []).filter(resolvesHere)) : null;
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
  const [markets, rows, board] = await Promise.all([
    getMarkets().catch(() => null),
    cachedCalendar({ from: now - 2 * 3600_000, to: now + DECK_HORIZON }).catch(() => [] as CalendarRow[]),
    cachedCrowdBoard().catch(() => null),
  ]);
  const info = markets?.get(symbol);
  return info ? { symbol, info, rows, board, now } : null;
}

