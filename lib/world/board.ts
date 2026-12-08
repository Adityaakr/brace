/**
 * World's live markets as the Predictions page's lead board: one section per
 * World category (economics, finance, crypto, politics, culture, sports), each
 * card one World event with its likeliest outcomes. Pure and client-safe: the
 * server reads World (WorldClient.categoryEvents) and passes the events in.
 *
 * Every number is World's own quote (the YES mid, as the crowd strip reads
 * it); an outcome with nothing quoted is left out and an event with nothing
 * quoted is not shown, never guessed. Up/Down rounds are left out: the rounds
 * board above the list trades them live.
 */
import { eventHeadline, lowerBound, stripProb } from "./ticker";
import type { WorldEvent, WorldMarket } from "./types";

/** World's categories the board shows, in display order. */
export const BOARD_CATEGORIES = ["economics", "finance", "crypto", "politics", "culture", "sports"] as const;
export type BoardCategory = (typeof BOARD_CATEGORIES)[number];

export const BOARD_LABEL: Record<BoardCategory, string> = {
  economics: "Economics",
  finance: "Finance",
  crypto: "Crypto",
  politics: "Politics",
  culture: "Culture",
  sports: "Sports",
};

/** World series that ask the same question as a Brace crowd catalog key (the Fed's next meeting). */
export const WORLD_SAME_QUESTION: Record<string, string> = {
  WXFEDTARGET: "fed",
};

/** An Up/Down series: WX{ASSET}{N}M. */
const UPDOWN = /^WX([A-Z0-9]+?)(\d+)M$/;

export interface BoardOutcome {
  label: string;
  /** World's YES mid (or the one side quoted), 0–1. */
  prob: number;
  /** What one YES contract costs on World right now, 0–1; null when no ask rests. */
  ask: number | null;
  ticker: string;
}

export interface BoardCard {
  ticker: string;
  series: string;
  category: BoardCategory;
  title: string;
  /** The strip's one-line read ("25 bps increase 97%", "Yes 84%"). */
  headline: string;
  /** The likeliest quoted outcomes, at most `OUTCOMES_MAX`; a strike ladder's rungs nearest even odds, in strike order. */
  outcomes: BoardOutcome[];
  /** Quoted outcomes not listed. */
  more: number;
  volumeUsd: number;
  openInterestUsd: number;
  /** When it resolves (World's strike date, else the latest market close), epoch ms. */
  closesAt: number | null;
  /** The market on world.xyz. */
  url: string;
  /** The Brace crowd catalog key it shares, when it asks the same question ("fed"). */
  topic: string | null;
}

export interface BoardSection {
  category: BoardCategory;
  label: string;
  cards: BoardCard[];
  /** Live events with a quote in this category, before the cap. */
  count: number;
}

export const OUTCOMES_MAX = 3;
export const PER_CATEGORY = 6;

const isRound = (series: string) => UPDOWN.test(series);

/** True when the outcomes are independent rungs of one number ("Above 4.5%", "Above 5.5%", …). */
export function isStrikeLadder(ev: WorldEvent): boolean {
  return !ev.mutuallyExclusive && ev.markets.length > 1 && ev.markets.every((m) => lowerBound(m.label) !== null);
}

/**
 * Quoted outcomes, likeliest first. A one-market event reads as "Yes". A
 * strike ladder reads by strike instead: the rungs nearest even odds (two-sided
 * quotes first, as the strip does: far rungs carry resting 1¢ asks), shown low
 * to high, so "Above 4.5%" never sits under "Above 6.5%".
 */
export function boardOutcomes(ev: WorldEvent): BoardOutcome[] {
  const quoted = ev.markets.flatMap((m: WorldMarket) => {
    const p = m.status === "active" || m.status === "" ? stripProb(m) : null;
    return p === null ? [] : [{ o: { label: ev.markets.length === 1 ? "Yes" : m.label, prob: p, ask: m.yesAsk, ticker: m.ticker }, firm: m.yesBid !== null && m.yesAsk !== null }];
  });
  if (isStrikeLadder(ev) && quoted.length > 1) {
    const firm = quoted.filter((q) => q.firm);
    const pool = (firm.length >= 2 ? firm : quoted).map((q) => q.o);
    const near = [...pool].sort((a, b) => Math.abs(a.prob - 0.5) - Math.abs(b.prob - 0.5)).slice(0, OUTCOMES_MAX);
    const rest = quoted.map((q) => q.o).filter((o) => !near.includes(o));
    return [...near.sort((a, b) => lowerBound(a.label)! - lowerBound(b.label)!), ...rest];
  }
  return quoted.map((q) => q.o).sort((a, b) => b.prob - a.prob);
}

/** The card for one event, or null when nothing on it is quoted (or it is an Up/Down round). */
export function boardCard(ev: WorldEvent, category: BoardCategory): BoardCard | null {
  if (isRound(ev.seriesTicker)) return null;
  const headline = eventHeadline(ev);
  const outs = boardOutcomes(ev);
  if (!headline || !outs.length) return null;
  const closes = Math.max(0, ...ev.markets.map((m) => m.closeTime));
  return {
    ticker: ev.ticker,
    series: ev.seriesTicker,
    category,
    title: ev.title,
    headline,
    outcomes: outs.slice(0, OUTCOMES_MAX),
    more: Math.max(0, outs.length - OUTCOMES_MAX),
    volumeUsd: ev.volumeUsd,
    openInterestUsd: ev.openInterestUsd,
    closesAt: ev.strikeAt ?? (closes || null),
    url: ev.url,
    topic: WORLD_SAME_QUESTION[ev.seriesTicker] ?? null,
  };
}

/**
 * Category listings → board sections, in BOARD_CATEGORIES order. Within a
 * category, a question Brace also prices (the Fed's next meeting) leads, then
 * World's traded volume; a series listing several meetings keeps the soonest.
 * Categories World is not answering for, or with nothing quoted, are left out.
 */
export function worldBoard(byCategory: { category: string; events: WorldEvent[] }[], now: number, perCategory = PER_CATEGORY): BoardSection[] {
  const seen = new Set<string>();
  const out: BoardSection[] = [];
  for (const category of BOARD_CATEGORIES) {
    const read = byCategory.find((c) => c.category === category);
    if (!read) continue;
    const cards: BoardCard[] = [];
    for (const ev of read.events) {
      if (seen.has(ev.ticker)) continue;
      seen.add(ev.ticker);
      const card = boardCard(ev, category);
      // Resolved or past its close: not a market anyone can trade now.
      if (!card || (card.closesAt !== null && card.closesAt < now)) continue;
      cards.push(card);
    }
    const soonest = new Map<string, BoardCard>();
    for (const c of cards) {
      if (!c.topic) continue;
      const cur = soonest.get(c.topic);
      if (!cur || (c.closesAt ?? Infinity) < (cur.closesAt ?? Infinity)) soonest.set(c.topic, c);
    }
    const kept = cards.filter((c) => !c.topic || soonest.get(c.topic) === c);
    kept.sort((a, b) => Number(!!b.topic) - Number(!!a.topic) || b.volumeUsd - a.volumeUsd);
    if (kept.length) out.push({ category, label: BOARD_LABEL[category], cards: kept.slice(0, perCategory), count: kept.length });
  }
  return out;
}

/** Two answers to one question resolve within this of each other (the same Fed meeting). */
export const SAME_QUESTION_MS = 3 * 86_400_000;

/** True when two close times can be the same meeting: within three days, or either unknown. */
export function sameMeeting(a: number | null, b: number | null): boolean {
  return a === null || b === null || Math.abs(a - b) <= SAME_QUESTION_MS;
}

/**
 * The board's card for a Brace crowd catalog key ("fed"), if World lists that
 * question; with `closesAt`, only when World's market resolves within three
 * days of it (the same meeting, not the next one).
 */
export function boardCardFor(sections: readonly BoardSection[], topic: string, closesAt?: number | null): BoardCard | null {
  for (const s of sections) for (const c of s.cards) if (c.topic === topic && (closesAt === undefined || sameMeeting(c.closesAt, closesAt))) return c;
  return null;
}
