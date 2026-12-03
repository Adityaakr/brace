/**
 * Hyperliquid HIP-4 outcome markets (no key, CORS *).
 *
 * Two reads answer every entry: `outcomeMeta` (the list of outcomes and
 * questions, cached 5 minutes) and `allMids` (every mid on the exchange in one
 * call, weight 2, cached 60 s). An outcome's side trades as the coin
 * `"#" + (10 × outcome + side)`; side 0 is YES (or participant A).
 *
 * Descriptions are `key:value|key:value` strings, e.g.
 *   institution:Federal Open Market Committee|scheduledDecision:20261209-1900
 */
import { HttpClient } from "@/lib/markets/http";
import type { Meter } from "@/lib/markets/metrics";
import type { CatalogEntry } from "./catalog";
import { crowdTtlMs } from "./config";
import { categoricalHeadline, pct, renormalise, touchHeadline } from "./shape";
import type { CrowdMarket, CrowdOutcome } from "./types";

export const HL_INFO = "https://api.hyperliquid.xyz/info";
/** HIP-4 markets have no per-market web URL we could verify; link the outcomes app. */
const HL_URL = "https://app.hyperliquid.xyz/outcomes";

export interface HlOutcome {
  outcome: number;
  name: string;
  fields: Record<string, string>;
  sides: string[];
}
export interface HlQuestion {
  question: number;
  name: string;
  fields: Record<string, string>;
  named: number[];
  fallback: number;
  settled: number[];
}
export interface HlMeta {
  outcomes: Map<number, HlOutcome>;
  questions: HlQuestion[];
}

/** "a:1|b:x y" → {a: "1", b: "x y"}. Values may contain ":" (times do not). */
export function parseFields(desc: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of desc.split("|")) {
    const i = part.indexOf(":");
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

/** "20261209-1900" (UTC) → epoch ms. */
export function hlTime(s: string | undefined): number | null {
  const m = s && /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(s);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null;
}

export function parseMeta(raw: unknown): HlMeta {
  const r = raw as { outcomes?: unknown[]; questions?: unknown[] };
  if (!Array.isArray(r?.outcomes) || !Array.isArray(r?.questions)) throw new Error("expected {outcomes, questions}");
  const outcomes = new Map<number, HlOutcome>();
  for (const o of r.outcomes as Record<string, unknown>[]) {
    const id = Number(o.outcome);
    if (!Number.isFinite(id)) continue;
    outcomes.set(id, {
      outcome: id,
      name: String(o.name ?? ""),
      fields: parseFields(String(o.description ?? "")),
      sides: Array.isArray(o.sideSpecs) ? (o.sideSpecs as { name?: string }[]).map((s) => String(s.name ?? "")) : [],
    });
  }
  const questions = (r.questions as Record<string, unknown>[]).map((q) => ({
    question: Number(q.question),
    name: String(q.name ?? ""),
    fields: parseFields(String(q.description ?? "")),
    named: Array.isArray(q.namedOutcomes) ? (q.namedOutcomes as number[]).map(Number) : [],
    fallback: Number(q.fallbackOutcome),
    settled: Array.isArray(q.settledNamedOutcomes) ? (q.settledNamedOutcomes as number[]).map(Number) : [],
  }));
  return { outcomes, questions };
}

export function parseMids(raw: unknown): Map<string, number> {
  if (!raw || typeof raw !== "object") throw new Error("expected a mids object");
  const out = new Map<string, number>();
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(v);
    if (Number.isFinite(n)) out.set(k, n);
  }
  return out;
}

const coin = (outcome: number, side = 0) => `#${outcome * 10 + side}`;

const RATE_LABEL: Record<string, string> = {
  "template:policyRateNoChange": "Hold",
  "template:policyRateDecrease": "Cut",
  "template:policyRateIncrease": "Hike",
};

/** The next undecided policy-rate question for an institution. */
export function policyRateMarket(entry: CatalogEntry, meta: HlMeta, mids: Map<string, number>, now: number): CrowdMarket | null {
  const ref = entry.hyperliquid;
  if (ref?.template !== "policyRateDecision") return null;
  const qs = meta.questions
    .filter((q) => q.name === "template:policyRateDecision" && q.fields.institution === ref.institution)
    .map((q) => ({ q, at: hlTime(q.fields.scheduledDecision) ?? Infinity }))
    .filter((x) => x.at > now - 3 * 3600_000 && x.q.settled.length === 0)
    .sort((a, b) => a.at - b.at);
  const hit = qs[0];
  if (!hit) return null;
  const outcomes: CrowdOutcome[] = [];
  for (const id of hit.q.named) {
    const o = meta.outcomes.get(id);
    const p = mids.get(coin(id));
    if (!o || p === undefined) continue;
    outcomes.push({ label: RATE_LABEL[o.name] ?? o.name.replace(/^template:/, ""), prob: p, bid: null, ask: null, ref: coin(id) });
  }
  if (!outcomes.length) return null;
  const norm = renormalise(outcomes);
  return {
    id: `hyperliquid:q${hit.q.question}`,
    source: "hyperliquid",
    topic: entry.topic,
    key: entry.key,
    title: `${entry.title}${hit.q.fields.decisionLabel ? ` (${hit.q.fields.decisionLabel})` : ""}`,
    shape: "categorical",
    outcomes: norm,
    headline: categoricalHeadline(norm),
    volumeUsd: null,
    closesAt: Number.isFinite(hit.at) ? hit.at : null,
    url: HL_URL,
    ...(entry.calendarKind ? { calendarKind: entry.calendarKind } : {}),
    asOf: now,
  };
}

/** Touch ladder on an HL perp: "BTC mark touches $70,000 before Jan 1". */
export function touchMarket(entry: CatalogEntry, meta: HlMeta, mids: Map<string, number>, now: number): CrowdMarket | null {
  const ref = entry.hyperliquid;
  if (ref?.template !== "priceTouch") return null;
  const spot = mids.get(ref.underlying);
  const rows = [...meta.outcomes.values()].filter((o) => o.name === "template:priceTouch" && o.fields.perp === ref.underlying);
  // Group by expiry; take the soonest live one.
  const byExpiry = new Map<number, HlOutcome[]>();
  for (const o of rows) {
    const t = hlTime(o.fields.time);
    if (t === null || t <= now) continue;
    byExpiry.set(t, [...(byExpiry.get(t) ?? []), o]);
  }
  const expiry = [...byExpiry.keys()].sort((a, b) => a - b)[0];
  if (expiry === undefined || spot === undefined) return null;
  const outcomes: CrowdOutcome[] = [];
  for (const o of byExpiry.get(expiry)!) {
    const strike = Number(o.fields.target);
    const p = mids.get(coin(o.outcome));
    if (!Number.isFinite(strike) || p === undefined) continue;
    const direction = strike >= spot ? "up" : "down";
    outcomes.push({ label: `${direction === "up" ? "↑" : "↓"} $${strike.toLocaleString("en-US")}`, prob: p, bid: null, ask: null, ref: coin(o.outcome), strike, direction });
  }
  if (!outcomes.length) return null;
  outcomes.sort((a, b) => (a.direction === b.direction ? (a.direction === "down" ? b.strike! - a.strike! : a.strike! - b.strike!) : a.direction === "down" ? -1 : 1));
  return {
    id: `hyperliquid:touch-${ref.underlying}-${expiry}`,
    source: "hyperliquid",
    topic: entry.topic,
    key: entry.key,
    title: `${ref.underlying} touches before ${new Date(expiry).toISOString().slice(0, 10)}`,
    shape: "touch",
    outcomes,
    headline: touchHeadline(outcomes),
    volumeUsd: null,
    closesAt: expiry,
    url: HL_URL,
    underlying: ref.underlying,
    asOf: now,
  };
}

/** Upcoming games of a competition (NFL), one matchup market each, soonest first. */
export function gameMarkets(entry: CatalogEntry, meta: HlMeta, mids: Map<string, number>, now: number, horizonMs = 10 * 86_400_000): CrowdMarket[] {
  const ref = entry.hyperliquid;
  if (ref?.template !== "sportsContestWinner") return [];
  const out: CrowdMarket[] = [];
  for (const o of meta.outcomes.values()) {
    if (o.name !== "template:sportsContestWinner" || o.fields.competition !== ref.competition) continue;
    const start = hlTime(o.fields.scheduledStart);
    if (start === null || start < now - 4 * 3600_000 || start > now + horizonMs) continue;
    const pa = mids.get(coin(o.outcome, 0));
    const pb = mids.get(coin(o.outcome, 1));
    if (pa === undefined || pb === undefined) continue;
    const a = o.fields.participantA ?? o.fields.shortNameA ?? "A";
    const b = o.fields.participantB ?? o.fields.shortNameB ?? "B";
    const outcomes = renormalise([
      { label: a, prob: pa, bid: null, ask: null, ref: coin(o.outcome, 0) },
      { label: b, prob: pb, bid: null, ask: null, ref: coin(o.outcome, 1) },
    ]);
    const fav = outcomes[0].prob >= outcomes[1].prob ? outcomes[0] : outcomes[1];
    out.push({
      id: `hyperliquid:o${o.outcome}`,
      source: "hyperliquid",
      topic: entry.topic,
      key: entry.key,
      title: `${a} vs ${b}`,
      shape: "matchup",
      outcomes,
      headline: `${fav.label} ${pct(fav.prob)}`,
      volumeUsd: null,
      closesAt: start,
      url: HL_URL,
      asOf: now,
    });
  }
  return out.sort((x, y) => (x.closesAt ?? 0) - (y.closesAt ?? 0));
}

export class HyperliquidSource {
  readonly http: HttpClient;
  private readonly ttl: number;
  private readonly now: () => number;

  constructor(opts: { fetchImpl?: typeof fetch; ttlMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}) {
    this.now = opts.now ?? Date.now;
    this.ttl = opts.ttlMs ?? crowdTtlMs();
    this.http = new HttpClient({ host: "api.hyperliquid.xyz", fetchImpl: opts.fetchImpl, timeoutMs: 6000, retries: 2, maxEntries: 20, now: this.now, sleep: opts.sleep });
  }

  meta(meter?: Meter): Promise<HlMeta> {
    return this.http.json({ url: HL_INFO, key: "outcomeMeta", method: "POST", body: { type: "outcomeMeta" }, ttlMs: 5 * 60_000, meter, parse: parseMeta });
  }

  /** Every mid on the exchange, with the time it was read. */
  mids(meter?: Meter): Promise<{ mids: Map<string, number>; readAt: number }> {
    return this.http.json({
      url: HL_INFO,
      key: "allMids",
      method: "POST",
      body: { type: "allMids" },
      ttlMs: this.ttl,
      meter,
      parse: (raw) => ({ mids: parseMids(raw), readAt: this.now() }),
    });
  }

  async read(entry: CatalogEntry, meter?: Meter): Promise<CrowdMarket[]> {
    const ref = entry.hyperliquid;
    if (!ref) return [];
    const [meta, { mids, readAt }] = await Promise.all([this.meta(meter), this.mids(meter)]);
    const now = this.now();
    const out =
      ref.template === "policyRateDecision"
        ? [policyRateMarket(entry, meta, mids, now)]
        : ref.template === "priceTouch"
          ? [touchMarket(entry, meta, mids, now)]
          : gameMarkets(entry, meta, mids, now);
    const stale = now - readAt > this.ttl;
    return out.filter((m): m is CrowdMarket => !!m).map((m) => ({ ...m, asOf: readAt, ...(stale ? { stale: true } : {}) }));
  }
}
