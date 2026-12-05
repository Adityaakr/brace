/**
 * Polymarket, read through Gamma (no key, CORS *). Prices are the ones
 * polymarket.com shows: `outcomePrices[0]` is the YES midpoint, or the last
 * trade when the spread is wider than 10¢; best bid and ask ride along.
 *
 * Every read goes through HttpClient: a 60 s fresh cache, coalescing of
 * concurrent readers, retries with backoff (about one call in three is reset
 * from some networks) and stale-on-error.
 */
import { HttpClient } from "@/lib/markets/http";
import type { Meter } from "@/lib/markets/metrics";
import type { CatalogEntry } from "./catalog";
import { crowdTtlMs } from "./config";
import { categoricalHeadline, bucketsHeadline, renormalise, touchHeadline, pct } from "./shape";
import type { CrowdMarket, CrowdOutcome, CrowdShape } from "./types";

export const GAMMA = "https://gamma-api.polymarket.com";
export const CLOB = "https://clob.polymarket.com";

/** The subset of a Gamma market Brace keeps. */
export interface GammaMarket {
  id: string;
  question: string;
  slug: string;
  groupItemTitle: string;
  groupItemThreshold: number;
  outcomes: string[];
  prices: number[];
  bestBid: number | null;
  bestAsk: number | null;
  tokenIds: string[];
  closed: boolean;
  active: boolean;
  endDate: number | null;
  gameStartTime: number | null;
  volume: number | null;
  volume24h: number | null;
  liquidity: number | null;
  description: string;
  resolutionSource: string;
}

export interface GammaEvent {
  id: string;
  slug: string;
  title: string;
  startDate: number | null;
  endDate: number | null;
  volume: number | null;
  volume24h: number | null;
  liquidity: number | null;
  description: string;
  resolutionSource: string;
  negRisk: boolean;
  closed: boolean;
  markets: GammaMarket[];
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};
const time = (v: unknown): number | null => {
  if (typeof v !== "string" || !v) return null;
  // Gamma mixes ISO ("2026-12-04T01:15:00Z") and SQL-ish ("2026-12-04 01:15:00+00") timestamps.
  const t = Date.parse(v.includes("T") ? v : v.replace(" ", "T").replace(/\+00$/, "Z"));
  return Number.isFinite(t) ? t : null;
};
/** Gamma returns some arrays as JSON-encoded strings. */
const strArr = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === "string" && v.startsWith("[")) {
    try {
      const a = JSON.parse(v);
      return Array.isArray(a) ? a.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
};

export function parseGammaMarket(raw: unknown): GammaMarket {
  const m = raw as Record<string, unknown>;
  return {
    id: String(m.id ?? ""),
    question: String(m.question ?? ""),
    slug: String(m.slug ?? ""),
    groupItemTitle: String(m.groupItemTitle ?? ""),
    groupItemThreshold: num(m.groupItemThreshold) ?? 0,
    outcomes: strArr(m.outcomes),
    prices: strArr(m.outcomePrices).map((p) => num(p) ?? 0),
    bestBid: num(m.bestBid),
    bestAsk: num(m.bestAsk),
    tokenIds: strArr(m.clobTokenIds),
    closed: m.closed === true,
    active: m.active !== false,
    endDate: time(m.endDate),
    gameStartTime: time(m.gameStartTime),
    volume: num(m.volumeNum ?? m.volume),
    volume24h: num(m.volume24hr),
    liquidity: num(m.liquidityNum ?? m.liquidity),
    description: typeof m.description === "string" ? m.description : "",
    resolutionSource: typeof m.resolutionSource === "string" ? m.resolutionSource : "",
  };
}

export function parseGammaEvent(raw: unknown): GammaEvent {
  const e = raw as Record<string, unknown>;
  if (!e || typeof e !== "object" || !Array.isArray(e.markets)) throw new Error("event without markets");
  return {
    id: String(e.id ?? ""),
    slug: String(e.slug ?? ""),
    title: String(e.title ?? ""),
    startDate: time(e.startDate),
    endDate: time(e.endDate),
    volume: num(e.volume),
    volume24h: num(e.volume24hr),
    liquidity: num(e.liquidity),
    description: typeof e.description === "string" ? e.description : "",
    resolutionSource: typeof e.resolutionSource === "string" ? e.resolutionSource : "",
    negRisk: e.negRisk === true,
    closed: e.closed === true,
    markets: (e.markets as unknown[]).map(parseGammaMarket).filter((m) => m.outcomes.length >= 2),
  };
}

const parseEvents = (raw: unknown): GammaEvent[] => {
  if (!Array.isArray(raw)) throw new Error("expected an array of events");
  return raw.map(parseGammaEvent);
};

/**
 * The current event of a series: the open event with the earliest end date;
 * ties go to the most recently started one (the "December" ladder over the
 * year-long "before 2027" ladder that shares its end date).
 */
export function currentEvent(events: GammaEvent[], now: number): GammaEvent | null {
  const open = events.filter((e) => !e.closed && (e.endDate ?? Infinity) > now && e.markets.some((m) => !m.closed));
  open.sort((a, b) => (a.endDate ?? Infinity) - (b.endDate ?? Infinity) || (b.startDate ?? 0) - (a.startDate ?? 0));
  return open[0] ?? null;
}

const yes = (m: GammaMarket): number => m.prices[0] ?? 0;
const url = (slug: string) => `https://polymarket.com/event/${slug}`;

/** "↑ 160" / "↓ 60" / "↑ 82,500" → strike and direction. */
export function parseTouchLabel(label: string): { strike: number; direction: "up" | "down" } | null {
  const m = /([↑↓])\s*\$?([\d,.]+)\s*([kK])?/.exec(label);
  if (!m) return null;
  const strike = Number(m[2].replace(/,/g, "")) * (m[3] ? 1000 : 1);
  return Number.isFinite(strike) ? { strike, direction: m[1] === "↑" ? "up" : "down" } : null;
}

function shapeFor(entry: CatalogEntry, ev: GammaEvent): CrowdShape {
  if (entry.topic === "crypto-targets") return "touch";
  if (ev.markets.length === 1) return "binary";
  if (entry.topic === "inflation" || entry.topic === "jobs" || entry.topic === "growth") return "buckets";
  return "categorical";
}

/**
 * The rules as a reader needs them: the venue's first paragraph, cut at a
 * sentence end near `max` characters. Long legal text ships in the HTML of
 * every visit, so it stays short; the venue link carries the rest.
 */
export function rulesSummary(text: string, max = 320): string | undefined {
  const para = text.split(/\n\s*\n/)[0]?.replace(/\s+/g, " ").trim() ?? "";
  if (!para) return undefined;
  if (para.length <= max) return para;
  const cut = para.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "));
  return end > max / 3 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(" "))}…`;
}

/** A resolution source worth linking: an http(s) URL only. */
const sourceUrl = (...xs: string[]): string | undefined => xs.map((x) => x.trim()).find((x) => /^https?:\/\/\S+$/.test(x));

/** Volume, liquidity and rules, when Gamma reports them (absent fields stay absent). */
function depth(v24: number | null, liq: number | null, desc: string, ...sources: string[]) {
  const rules = rulesSummary(desc);
  const src = sourceUrl(...sources);
  return {
    ...(v24 !== null ? { volume24hUsd: v24 } : {}),
    ...(liq !== null ? { liquidityUsd: liq } : {}),
    ...(rules ? { rules } : {}),
    ...(src ? { resolutionSource: src } : {}),
  };
}

/** One Gamma event → one CrowdMarket in Brace's shape. */
export function toCrowdMarket(entry: CatalogEntry, ev: GammaEvent, asOf: number): CrowdMarket {
  const shape = shapeFor(entry, ev);
  const base = {
    id: `polymarket:${ev.slug}`,
    source: "polymarket" as const,
    topic: entry.topic,
    key: entry.key,
    title: entry.title,
    shape,
    volumeUsd: ev.volume,
    closesAt: ev.endDate,
    url: url(ev.slug),
    asOf,
    ...depth(ev.volume24h, ev.liquidity, ev.description || ev.markets[0]?.description || "", ev.resolutionSource, ev.markets[0]?.resolutionSource ?? ""),
    ...(entry.underlying ? { underlying: entry.underlying } : {}),
    ...(entry.calendarKind ? { calendarKind: entry.calendarKind } : {}),
  };
  const ordered = [...ev.markets].sort((a, b) => a.groupItemThreshold - b.groupItemThreshold);
  if (shape === "touch") {
    const outcomes: CrowdOutcome[] = [];
    for (const m of ordered) {
      const t = parseTouchLabel(m.groupItemTitle || m.question);
      if (!t) continue;
      outcomes.push({
        label: `${t.direction === "up" ? "↑" : "↓"} $${t.strike.toLocaleString("en-US")}`,
        prob: m.closed ? (yes(m) >= 0.5 ? 1 : 0) : yes(m),
        bid: m.bestBid,
        ask: m.bestAsk,
        ref: m.tokenIds[0] ?? m.id,
        strike: t.strike,
        direction: t.direction,
        ...(m.closed ? { settled: true } : {}),
      });
    }
    // Downside strikes high → low, then upside low → high: nearest strikes in the middle.
    outcomes.sort((a, b) => (a.direction === b.direction ? (a.direction === "down" ? b.strike! - a.strike! : a.strike! - b.strike!) : a.direction === "down" ? -1 : 1));
    return { ...base, outcomes, headline: touchHeadline(outcomes) };
  }
  if (shape === "binary") {
    const m = ordered[0];
    const p = yes(m);
    const outcomes: CrowdOutcome[] = m.closed
      ? []
      : [
          { label: m.outcomes[0] ?? "Yes", prob: p, bid: m.bestBid, ask: m.bestAsk, ref: m.tokenIds[0] ?? m.id },
          { label: m.outcomes[1] ?? "No", prob: 1 - p, bid: m.bestAsk === null ? null : 1 - m.bestAsk, ask: m.bestBid === null ? null : 1 - m.bestBid, ref: m.tokenIds[1] ?? m.id },
        ];
    return { ...base, title: entry.title || ev.title, outcomes, headline: outcomes.length ? `${outcomes[0].label} ${pct(p)}` : "Settled" };
  }
  // Categorical and buckets: one YES market per outcome; drop settled ones and renormalise.
  const live = ordered.filter((m) => !m.closed);
  const outcomes = renormalise(
    live.map((m) => ({ label: m.groupItemTitle || m.question, prob: Math.max(0, yes(m)), bid: m.bestBid, ask: m.bestAsk, ref: m.tokenIds[0] ?? m.id })),
  );
  if (entry.key === "shutdown") {
    // "Government shutdown by …?" lists independent deadlines, not exclusive outcomes.
    const raw = live.map((m) => ({ label: `By ${m.groupItemTitle}`, prob: yes(m), bid: m.bestBid, ask: m.bestAsk, ref: m.tokenIds[0] ?? m.id }));
    return { ...base, shape: "binary", outcomes: raw, closesAt: live[0]?.endDate ?? ev.endDate, headline: raw[0] ? `${raw[0].label}: ${pct(raw[0].prob)}` : "No open deadline" };
  }
  return { ...base, outcomes, headline: shape === "buckets" ? bucketsHeadline(outcomes) : categoricalHeadline(outcomes) };
}

/** A game's moneyline market → a matchup CrowdMarket. */
export function gameToCrowdMarket(entry: CatalogEntry, m: GammaMarket, asOf: number): CrowdMarket {
  const outcomes = renormalise(
    m.outcomes.slice(0, 2).map((label, i) => ({
      label,
      prob: m.prices[i] ?? 0,
      bid: i === 0 ? m.bestBid : m.bestAsk === null ? null : 1 - m.bestAsk,
      ask: i === 0 ? m.bestAsk : m.bestBid === null ? null : 1 - m.bestBid,
      ref: m.tokenIds[i] ?? `${m.id}:${i}`,
    })),
  );
  const fav = outcomes.reduce((a, b) => (b.prob > a.prob ? b : a), outcomes[0]);
  return {
    id: `polymarket:${m.slug}`,
    source: "polymarket",
    topic: entry.topic,
    key: entry.key,
    title: `${m.outcomes[0]} vs ${m.outcomes[1]}`,
    shape: "matchup",
    outcomes,
    headline: fav ? `${fav.label} ${pct(fav.prob)}` : "",
    volumeUsd: m.volume,
    closesAt: m.gameStartTime ?? m.endDate,
    url: url(m.slug),
    asOf,
    ...depth(m.volume24h, m.liquidity, m.description, m.resolutionSource),
  };
}

/** One point of a CLOB price history. */
export interface PricePoint {
  t: number;
  p: number;
}

export class PolymarketSource {
  readonly gamma: HttpClient;
  readonly clob: HttpClient;
  private readonly ttl: number;
  private readonly now: () => number;

  constructor(opts: { fetchImpl?: typeof fetch; ttlMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}) {
    this.now = opts.now ?? Date.now;
    this.ttl = opts.ttlMs ?? crowdTtlMs();
    // Gamma queues excess requests instead of rejecting them; resets are the
    // common failure, so retry three times with short backoff.
    const common = { fetchImpl: opts.fetchImpl, timeoutMs: 8000, retries: 3, baseBackoffMs: 250, now: this.now, sleep: opts.sleep };
    this.gamma = new HttpClient({ host: "gamma-api.polymarket.com", maxEntries: 200, ...common });
    this.clob = new HttpClient({ host: "clob.polymarket.com", maxEntries: 300, ...common });
  }

  /** The catalog entry's current market(s), or [] when Polymarket lists none. */
  async read(entry: CatalogEntry, meter?: Meter): Promise<CrowdMarket[]> {
    const ref = entry.polymarket;
    if (!ref) return [];
    if (ref.games) {
      const q = `sports_market_types=moneyline&tag_id=${encodeURIComponent(ref.games.tagId)}&closed=false&limit=${ref.games.take}&order=gameStartTime&ascending=true`;
      const { value: markets, readAt } = await this.gamma.json({
        url: `${GAMMA}/markets?${q}`,
        ttlMs: this.ttl,
        meter,
        parse: (raw) => {
          if (!Array.isArray(raw)) throw new Error("expected an array of markets");
          return { value: raw.map(parseGammaMarket), readAt: this.now() };
        },
      });
      const now = this.now();
      return markets
        .filter((m) => !m.closed && (m.gameStartTime ?? Infinity) > now - 4 * 3600_000)
        .map((m) => this.stamp(gameToCrowdMarket(entry, m, readAt), now));
    }
    const u = ref.slug
      ? `${GAMMA}/events?slug=${encodeURIComponent(ref.slug)}`
      : `${GAMMA}/events?series_id=${encodeURIComponent(ref.seriesId!)}&closed=false&order=endDate&ascending=true&limit=4`;
    const { value: events, readAt } = await this.gamma.json({
      url: u,
      ttlMs: this.ttl,
      meter,
      parse: (raw) => ({ value: parseEvents(raw), readAt: this.now() }),
    });
    const now = this.now();
    const ev = currentEvent(events, now);
    return ev ? [this.stamp(toCrowdMarket(entry, ev, readAt), now)] : [];
  }

  /** Flag markets served from cache past freshness (the source was failing). */
  private stamp(m: CrowdMarket, now: number): CrowdMarket {
    return now - m.asOf > this.ttl ? { ...m, stale: true } : m;
  }

  /**
   * Price history of one outcome token from the CLOB, oldest first.
   * interval: 1d | 1w | 1m | max; fidelity in minutes. Cached 5 minutes.
   */
  async history(tokenId: string, interval: "1d" | "1w" | "1m" | "max" = "1w", fidelity = 60, meter?: Meter): Promise<PricePoint[]> {
    return this.clob.json({
      url: `${CLOB}/prices-history?market=${encodeURIComponent(tokenId)}&interval=${interval}&fidelity=${fidelity}`,
      ttlMs: 5 * 60_000,
      meter,
      parse: (raw) => {
        const h = (raw as { history?: unknown }).history;
        if (!Array.isArray(h)) throw new Error("expected {history: []}");
        return h
          .map((x) => ({ t: Number((x as { t: unknown }).t) * 1000, p: Number((x as { p: unknown }).p) }))
          .filter((x) => Number.isFinite(x.t) && Number.isFinite(x.p));
      },
    });
  }
}
