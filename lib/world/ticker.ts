/**
 * World's live markets as items for the "What the crowd expects" strip, and
 * the merge that puts them first and drops another source's copy of the same
 * question. Pure and client-safe: the server reads World (WorldClient.
 * categoryEvents) and passes the events in.
 *
 * What is shown, per event, from World's own quotes (mid of the book; an
 * outcome with no quote on either side is left out, never guessed):
 *
 *   one market                       "Yes 84%"
 *   exclusive outcomes (Fed, counts) "25 bps increase 97%"
 *   ranges of a number (S&P close)   "Most likely 7,200 to 7,399.99 (23%), median 7,400 to 7,599.99"
 *   thresholds (CPI peak, oil high)  "Above 6.0% 4%": the live rung nearest even odds
 *   hourly Up/Down round             "Up 71%, to beat $60.30"
 *
 * Up/Down rounds: only the hourly round of the assets Brace trades (SOL, BTC,
 * ETH, HYPE, XRP); the 5- and 15-minute rounds sit near 0% or 100% within
 * minutes and would read as noise in a strip.
 */
import { bucketsHeadline, pct, renormalise } from "@/lib/crowd/shape";
import type { CrowdOutcome } from "@/lib/crowd/types";
import type { WorldEvent, WorldMarket } from "./types";
import { currentRound, priceFromSubtitle, ROUND_ASSETS } from "./updown";

/** World's categories the strip reads, in display order. */
export const TICKER_CATEGORIES = ["economics", "crypto", "finance"] as const;
export type TickerCategory = (typeof TICKER_CATEGORIES)[number];

/** One strip item, whatever its source. */
export interface TickerItem {
  key: string;
  title: string;
  headline: string;
  /** Brand key for the mark ("world", "polymarket", …). */
  source: string;
  /** The source's name, as the badge shows it. */
  label: string;
  url: string;
  /** True when the source is failing: the strip says "Source unavailable" instead of a number. */
  stale: boolean;
  /** When the question resolves (epoch ms), for matching the same question across sources. */
  closesAt?: number | null;
  /** The catalog question this answers ("fed"), when it is one Brace's crowd catalog also asks. */
  topic?: string;
}

/** World series that ask the same question as a crowd catalog key. */
const SAME_QUESTION: Record<string, string> = {
  WXFEDTARGET: "fed",
};

/** Two answers to one question resolve within this of each other (the same Fed meeting, say). */
const SAME_DAY_MS = 3 * 86_400_000;

/** At most this many World items, so the loop stays readable. */
export const WORLD_TICKER_MAX = 22;

/** An Up/Down series: WX{ASSET}{N}M. */
const UPDOWN = /^WX([A-Z0-9]+?)(\d+)M$/;

/**
 * The YES probability the strip shows: the YES mid, else both NO sides, else
 * the one YES side quoted. A lone NO quote is not read as a YES price: World
 * leaves resting half-cent NO asks on markets nobody trades, and 1 minus that
 * would print ">99%".
 */
export function stripProb(m: Pick<WorldMarket, "yesBid" | "yesAsk" | "noBid" | "noAsk">): number | null {
  if (m.yesBid !== null && m.yesAsk !== null) return (m.yesBid + m.yesAsk) / 2;
  if (m.noBid !== null && m.noAsk !== null) return 1 - (m.noBid + m.noAsk) / 2;
  return m.yesAsk ?? m.yesBid;
}

const live = (ms: WorldMarket[]) =>
  ms.flatMap((m) => {
    const p = m.status === "active" || m.status === "" ? stripProb(m) : null;
    return p === null ? [] : [{ ...m, prob: p }];
  });

/** "$60.30", "$47,830", "$0.7997". */
export function usd(v: number): string {
  const digits = v >= 1000 ? 0 : v >= 1 ? 2 : 4;
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** Lower bound of a range or threshold label ("7,200 to 7,399.99" → 7200, "Below $45,000" → -∞); null when the label is not a number. */
export function lowerBound(label: string): number | null {
  const n = /\$?\s*(\d[\d,]*(?:\.\d+)?)\s*([kKmMbBtT](?![a-z]))?/.exec(label);
  if (!n) return null;
  const mult = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[(n[2] ?? "").toLowerCase() as "k"] ?? 1;
  const v = Number(n[1]!.replace(/,/g, "")) * mult;
  if (!Number.isFinite(v)) return null;
  return /^\s*(below|under|less than)\b/i.test(label) ? -Infinity : v;
}

const isRange = (label: string) => /\d\s*(to|-|–)\s*\$?\d/.test(label);
const isThreshold = (label: string) => /\b(above|below|under|over|more than|less than|at least|or above|or more|or below|or less)\b/i.test(label);

/** The strip's headline for a non-round event, or null when nothing on it is quoted. */
export function eventHeadline(ev: WorldEvent): string | null {
  const all = live(ev.markets);
  if (!all.length) return null;
  if (ev.markets.length === 1) return `Yes ${pct(all[0]!.prob)}`;
  // Outcomes with a two-sided YES book, when there are some: World leaves resting ~1¢ asks on
  // every far bucket and rung, and those would outweigh the markets people actually trade.
  const firm = all.filter((m) => m.yesBid !== null && m.yesAsk !== null);
  const quoted = firm.length >= 2 || (firm.length === 1 && !ev.mutuallyExclusive) ? firm : all;

  const outcomes: CrowdOutcome[] = quoted.map((m) => ({ label: m.label, prob: m.prob, bid: m.yesBid, ask: m.yesAsk, ref: m.ticker }));
  const labels = quoted.map((m) => m.label);

  // Ranges of one number (index close, launch count): exclusive buckets in ascending order.
  if (labels.every((l) => isRange(l) || isThreshold(l)) && labels.some(isRange) && labels.every((l) => lowerBound(l) !== null)) {
    const sorted = renormalise(outcomes).sort((a, b) => lowerBound(a.label)! - lowerBound(b.label)!);
    return bucketsHeadline(sorted);
  }
  // Exclusive outcomes (the Fed's brackets): the likeliest at its own price, as World shows it. Not
  // renormalised: ask-only tails would pull a 97% favourite down to 94%.
  if (ev.mutuallyExclusive) {
    const top = outcomes.reduce((a, b) => (b.prob > a.prob ? b : a));
    return `${top.label} ${pct(top.prob)}`;
  }
  // Independent thresholds (year peak above 6%, above 6.5%, …): the rung nearest even odds says the most.
  if (labels.every(isThreshold)) {
    const near = outcomes.reduce((a, b) => (Math.abs(b.prob - 0.5) < Math.abs(a.prob - 0.5) ? b : a));
    return `${near.label} ${pct(near.prob)}`;
  }
  // Independent named outcomes (which company is acquired): the likeliest.
  const top = outcomes.reduce((a, b) => (b.prob > a.prob ? b : a));
  return `${top.label} ${pct(top.prob)}`;
}

/** The hourly round's item for one of Brace's assets, or null when no round is open and quoted. */
function roundItem(ev: WorldEvent, asset: string, now: number): TickerItem | null {
  const m = currentRound(ev.markets, now);
  const up = m ? stripProb(m) : null;
  if (!m || up === null || m.closeTime - now < 60_000) return null;
  const beat = m.openPrice ?? priceFromSubtitle(m.label);
  return {
    key: `world:${ev.seriesTicker}`,
    title: `${asset} up or down this hour`,
    headline: `Up ${pct(up)}${beat !== null ? `, to beat ${usd(beat)}` : ""}`,
    source: "world",
    label: "World",
    url: ev.url,
    stale: false,
    closesAt: m.closeTime,
  };
}

/**
 * World events (per category, in TICKER_CATEGORIES order) → strip items:
 * the economics first (the Fed leads), then crypto, then finance, each by
 * World's traded volume; events with nothing quoted are left out.
 */
export function worldTickerItems(byCategory: { category: string; events: WorldEvent[] }[], now: number, max = WORLD_TICKER_MAX): TickerItem[] {
  const out: TickerItem[] = [];
  const seen = new Set<string>();
  const order = (c: string) => {
    const i = (TICKER_CATEGORIES as readonly string[]).indexOf(c);
    return i < 0 ? TICKER_CATEGORIES.length : i;
  };
  for (const { events } of [...byCategory].sort((a, b) => order(a.category) - order(b.category))) {
    const rounds: { item: TickerItem; asset: string }[] = [];
    const rest: { item: TickerItem; vol: number; lead: boolean }[] = [];
    for (const ev of events) {
      if (seen.has(ev.ticker)) continue;
      seen.add(ev.ticker);
      const ud = UPDOWN.exec(ev.seriesTicker);
      if (ud) {
        // Hourly rounds of Brace's assets only.
        const asset = ud[1]!;
        if (ud[2] !== "60" || !(ROUND_ASSETS as readonly string[]).includes(asset)) continue;
        const r = roundItem(ev, asset, now);
        if (r) rounds.push({ item: r, asset });
        continue;
      }
      const headline = eventHeadline(ev);
      if (!headline) continue;
      const closes = Math.max(0, ...ev.markets.map((m) => m.closeTime));
      const topic = SAME_QUESTION[ev.seriesTicker];
      rest.push({
        item: { key: `world:${ev.ticker}`, title: ev.title, headline, source: "world", label: "World", url: ev.url, stale: false, closesAt: ev.strikeAt ?? (closes || null), topic },
        vol: ev.volumeUsd,
        // The next meeting of a question Brace prices (the Fed) leads its category.
        lead: !!topic,
      });
    }
    // A series can list several meetings: keep the soonest of each catalog question.
    const firstOfTopic = new Map<string, TickerItem>();
    for (const r of rest) {
      const t = r.item.topic;
      if (!t) continue;
      const cur = firstOfTopic.get(t);
      if (!cur || (r.item.closesAt ?? Infinity) < (cur.closesAt ?? Infinity)) firstOfTopic.set(t, r.item);
    }
    const kept = rest.filter((r) => !r.item.topic || firstOfTopic.get(r.item.topic) === r.item);
    kept.sort((a, b) => Number(b.lead) - Number(a.lead) || b.vol - a.vol);
    const rank = (a: string) => (ROUND_ASSETS as readonly string[]).indexOf(a);
    rounds.sort((a, b) => rank(a.asset) - rank(b.asset));
    out.push(...kept.map((r) => r.item), ...rounds.map((r) => r.item));
  }
  return out.slice(0, max);
}

/** The strip's single World line when World is configured but not answering. */
export function worldUnavailable(): TickerItem {
  return { key: "world:unavailable", title: "World markets", headline: "Source unavailable", source: "world", label: "World", url: "https://world.xyz", stale: true };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * World first, then the other sources minus any question World already
 * answers: the same catalog key resolving within a few days (the same Fed
 * meeting), or the same title. World's figure wins because World is where
 * Brace trades it.
 */
export function mergeTicker(worldItems: TickerItem[], others: TickerItem[]): TickerItem[] {
  const live = worldItems.filter((w) => !w.stale);
  const titles = new Set(live.map((w) => norm(w.title)));
  const dupe = (o: TickerItem) =>
    titles.has(norm(o.title)) ||
    live.some((w) => w.topic && w.topic === (o.topic ?? o.key) && (w.closesAt == null || o.closesAt == null || Math.abs(w.closesAt - o.closesAt) <= SAME_DAY_MS));
  return [...worldItems, ...others.filter((o) => !dupe(o))];
}
