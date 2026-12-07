/**
 * Jupiter Prediction Markets, read for odds only (Brace trades on World, not
 * here). Jupiter's Prediction API (api.jup.ag/prediction/v1, beta) re-serves
 * Polymarket's books on Solana as POLY-<Polymarket event id>, plus its own
 * Forecast rounds (provider=bisonfi). Its Kalshi markets are legacy: Jupiter
 * refuses new buys on them (kalshi_buys_disabled), and the listings Brace
 * reads are Polymarket's.
 *
 *   GET /events/search?query=…            find the catalog question's events
 *   GET /events/{eventId}?includeMarkets=true   its markets with pricing
 *
 * Prices are micro-USD integers (975000 = 97.5¢). The YES mid is the mean of
 * Jupiter's buy and sell YES prices. Each Jupiter event is mapped onto the
 * Gamma shape and through the same converter as Polymarket, so headlines,
 * bucket order and CLOB token refs (for price history) read identically.
 *
 * No key needed for reads (JUPITER_API_KEY raises the rate limit when set).
 * Every read goes through HttpClient: TTL cache, coalescing, retries,
 * stale-on-error.
 */
import { HttpClient } from "@/lib/markets/http";
import type { Meter } from "@/lib/markets/metrics";
import type { CatalogEntry } from "./catalog";
import { crowdTtlMs } from "./config";
import { rulesSummary, toCrowdMarket, type GammaEvent, type GammaMarket } from "./polymarket";
import type { CrowdMarket } from "./types";

export const JUP_PREDICTION = "https://api.jup.ag/prediction/v1";
export const jupiterEventUrl = (eventId: string) => `https://jup.ag/prediction/${encodeURIComponent(eventId)}`;

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const micro = (v: unknown): number | null => {
  const n = num(v);
  return n === null ? null : n / 1e6;
};
const iso = (v: unknown): number | null => {
  const t = typeof v === "string" && v ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** One search hit: enough to pick the current event. */
export interface JupiterHit {
  eventId: string;
  title: string;
  closesAt: number | null;
  active: boolean;
}

export function parseHits(raw: unknown): JupiterHit[] {
  if (!isObj(raw) || !Array.isArray(raw.data)) throw new Error("expected { data: [] }");
  return raw.data.filter(isObj).map((e) => {
    const meta = isObj(e.metadata) ? e.metadata : {};
    return { eventId: str(e.eventId), title: str(meta.title), closesAt: iso(meta.closeTime), active: e.isActive !== false };
  });
}

/** The live question among the hits: title matches, still open, earliest close first. */
export function pickHit(hits: JupiterHit[], title: RegExp, now: number): JupiterHit | null {
  const open = hits.filter((h) => h.eventId && h.active && title.test(h.title) && (h.closesAt ?? Infinity) > now);
  open.sort((a, b) => (a.closesAt ?? Infinity) - (b.closesAt ?? Infinity));
  return open[0] ?? null;
}

/** "2.9%" → 2.9, "250k+" → 250000, "<1.5%" → 1.5; NaN when the label has no number. */
function threshold(label: string): number {
  const m = /(-?\d[\d,]*(?:\.\d+)?)\s*([kKmM])?/.exec(label);
  if (!m) return NaN;
  const n = Number(m[1].replace(/,/g, ""));
  const mult = m[2] ? (/k/i.test(m[2]) ? 1e3 : 1e6) : 1;
  // "Less than"/"<" sorts before the same number, "more than"/"+"/">" after it.
  const nudge = /less|below|under|<|≤/i.test(label) ? -1e-6 : /more|above|over|\+|>|≥/i.test(label) ? 1e-6 : 0;
  return n * mult + nudge;
}

/** Jupiter's /events/{id} answer → the Gamma shape the shared converter reads. */
export function toGammaEvent(raw: unknown): GammaEvent & { eventId: string } {
  const e = isObj(raw) && isObj(raw.data) ? raw.data : raw;
  if (!isObj(e)) throw new Error("event is not an object");
  const meta = isObj(e.metadata) ? e.metadata : {};
  const eventId = str(e.eventId);
  if (!eventId) throw new Error("event has no eventId");
  const listed = Array.isArray(e.markets) ? e.markets.filter(isObj) : [];
  const nums = listed.map((m) => threshold(str(m.title)));
  const numeric = nums.length > 1 && nums.every((n) => Number.isFinite(n));
  const markets: GammaMarket[] = listed.map((m, i) => {
    const p = isObj(m.pricing) ? m.pricing : {};
    const ask = micro(p.buyYesPriceUsd);
    const bid = micro(p.sellYesPriceUsd);
    const mid = ask !== null && bid !== null ? (ask + bid) / 2 : (ask ?? bid ?? 0);
    const tokens = Array.isArray(m.clobTokenIds) ? m.clobTokenIds.map(String) : [];
    const outcomes = Array.isArray(m.outcomes) && m.outcomes.length >= 2 ? m.outcomes.map(String) : ["Yes", "No"];
    const close = num(m.closeTime);
    return {
      id: str(m.marketId),
      question: str(m.title),
      slug: str(meta.slug),
      groupItemTitle: str(m.title),
      groupItemThreshold: numeric ? nums[i] : i,
      outcomes,
      prices: [mid, 1 - mid],
      bestBid: bid,
      bestAsk: ask,
      tokenIds: tokens.length ? tokens : [str(m.marketId)],
      closed: str(m.status) !== "open",
      active: str(m.status) === "open",
      endDate: close && close > 0 ? close * 1000 : null,
      gameStartTime: null,
      volume: micro(p.volume),
      volume24h: null,
      liquidity: null,
      description: str(m.rulesPrimary),
      resolutionSource: "",
    };
  });
  return {
    eventId,
    id: eventId,
    slug: str(meta.slug),
    title: str(meta.title),
    startDate: null,
    endDate: iso(meta.closeTime),
    volume: micro(e.volumeUsd),
    volume24h: micro(e.volume24hr),
    liquidity: null,
    description: str(e.closeCondition),
    resolutionSource: "",
    negRisk: false,
    closed: e.isActive === false,
    markets,
  };
}

/** A Jupiter event → Brace's CrowdMarket, sourced and linked as Jupiter. */
export function jupiterCrowdMarket(entry: CatalogEntry, ev: GammaEvent & { eventId: string }, asOf: number): CrowdMarket {
  const m = toCrowdMarket(entry, ev, asOf);
  const rules = rulesSummary(ev.markets[0]?.description ?? "");
  return {
    ...m,
    id: `jupiter:${ev.eventId}`,
    source: "jupiter",
    url: jupiterEventUrl(ev.eventId),
    ...(rules ? { rules } : {}),
  };
}

export class JupiterSource {
  readonly http: HttpClient;
  private readonly ttl: number;
  private readonly now: () => number;
  private readonly headers: Record<string, string>;

  constructor(opts: { fetchImpl?: typeof fetch; ttlMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void>; apiKey?: string | null } = {}) {
    this.now = opts.now ?? Date.now;
    this.ttl = opts.ttlMs ?? crowdTtlMs();
    const key = opts.apiKey === undefined ? process.env.JUPITER_API_KEY?.trim() || null : opts.apiKey;
    this.headers = key ? { "x-api-key": key } : {};
    this.http = new HttpClient({ host: "api.jup.ag", maxEntries: 200, fetchImpl: opts.fetchImpl, timeoutMs: 8000, retries: 2, baseBackoffMs: 250, now: this.now, sleep: opts.sleep });
  }

  /** The catalog entry's current question on Jupiter, or [] when Jupiter lists none. */
  async read(entry: CatalogEntry, meter?: Meter): Promise<CrowdMarket[]> {
    const ref = entry.jupiter;
    if (!ref) return [];
    const q = new URLSearchParams({ query: ref.query, limit: "20" });
    // The search changes slowly (a new dated event each cycle): cache it 5 minutes, the prices 60 s.
    const hits = await this.http.json({ url: `${JUP_PREDICTION}/events/search?${q}`, headers: this.headers, ttlMs: 5 * 60_000, meter, parse: parseHits });
    const now = this.now();
    const hit = pickHit(hits, ref.title, now);
    if (!hit) return [];
    const { ev, readAt } = await this.http.json({
      url: `${JUP_PREDICTION}/events/${encodeURIComponent(hit.eventId)}?includeMarkets=true`,
      headers: this.headers,
      ttlMs: this.ttl,
      meter,
      parse: (raw) => ({ ev: toGammaEvent(raw), readAt: this.now() }),
    });
    if (!ev.markets.some((m) => !m.closed)) return [];
    const m = jupiterCrowdMarket(entry, ev, readAt);
    return [now - readAt > this.ttl ? { ...m, stale: true } : m];
  }
}
