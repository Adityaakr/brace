/**
 * Solana prediction positions on "My risk": Jupiter's prediction markets
 * (Polymarket and Kalshi books settled on Solana), read from
 *   GET api.jup.ag/prediction/v1/positions?ownerPubkey=<wallet>
 * No key. Prices and USD amounts are micro-USD integers as strings
 * (410000 = $0.41). Jupiter geo-blocks US and South Korean IPs, so the
 * route that calls this runs in a non-US Vercel region (fra1).
 *
 * A position whose event is a Brace calendar event (the Fed decision, CPI,
 * jobs) carries `calendarKind`, so My risk can show the bet next to the perp
 * it hedges or doubles.
 */
import { HttpClient, UpstreamError } from "@/lib/markets/http";
import type { Meter } from "@/lib/markets/metrics";

export const JUP_PREDICTION_API = "https://api.jup.ag/prediction/v1";

export type PredictionStatus = "open" | "closed" | "settled";

export interface PredictionPosition {
  id: string;
  venue: "jupiter-prediction";
  /** Where the book lives: "polymarket" or "kalshi". */
  provider: string;
  eventId: string;
  eventTitle: string;
  /** The outcome bought, e.g. "Natus Vincere" or "25 bps cut". */
  marketTitle: string;
  side: "yes" | "no";
  contracts: number;
  /** Average entry, 0–1. */
  avgPrice: number;
  /** Current price, 0–1; null once trading has closed. */
  mark: number | null;
  costUsd: number;
  valueUsd: number | null;
  pnlUsd: number | null;
  /** What the position pays if it resolves the bought way: $1 a contract. */
  payoutUsd: number;
  status: PredictionStatus;
  /** "yes" / "no" once settled. */
  result: string | null;
  claimable: boolean;
  closesAt: number | null;
  category: string;
  isLive: boolean;
  /** Brace calendar kind this event resolves on, when it is one. */
  calendarKind: "fomc" | "cpi" | "jobs" | null;
  url: string;
}

export interface PredictionSnapshot {
  address: string;
  positions: PredictionPosition[];
  /** Open positions only. */
  openValueUsd: number;
  asOf: number;
  error?: string;
  /** Jupiter refused the request from this region (US/KR IP). */
  geoBlocked?: boolean;
}

const micro = (x: unknown): number | null => {
  if (x === null || x === undefined || x === "") return null;
  const n = Number(x);
  return Number.isFinite(n) ? n / 1e6 : null;
};
const sec = (x: unknown): number | null => {
  const n = Number(x);
  return Number.isFinite(n) && n > 0 ? n * 1000 : null;
};

/** Event tags → the Brace calendar kind the event resolves on. */
export function calendarKindFor(tags: readonly string[], title = ""): PredictionPosition["calendarKind"] {
  const t = new Set(tags.map((x) => x.toLowerCase()));
  if (t.has("fomc") || t.has("fed-rates") || /fed decision/i.test(title)) return "fomc";
  if (t.has("cpi") || t.has("inflation") || /\bCPI\b/.test(title)) return "cpi";
  if (t.has("jobs-report") || t.has("nfp") || t.has("payrolls") || /jobs report|payrolls/i.test(title)) return "jobs";
  return null;
}

export function parsePredictionPositions(raw: unknown): PredictionPosition[] {
  const data = (raw as { data?: unknown })?.data;
  if (!Array.isArray(data)) throw new Error("jupiter prediction: data missing");
  return data.map((p: Record<string, unknown>) => {
    const ev = (p.eventMetadata ?? {}) as Record<string, unknown>;
    const mk = (p.marketMetadata ?? {}) as Record<string, unknown>;
    const result = (mk.result as string | null) ?? null;
    const status: PredictionStatus = result ? "settled" : mk.status === "open" ? "open" : "closed";
    const tags = Array.isArray(ev.tags) ? (ev.tags as string[]) : [];
    const eventTitle = String(ev.title ?? "");
    return {
      id: String(p.pubkey ?? `${p.marketId}:${p.isYes}`),
      venue: "jupiter-prediction",
      provider: String(mk.provider ?? "unknown"),
      eventId: String(p.eventId ?? ev.eventId ?? ""),
      eventTitle,
      marketTitle: String(mk.title ?? ""),
      side: p.isYes === false ? "no" : "yes",
      contracts: micro(p.contractsMicro) ?? Number(p.contracts),
      avgPrice: micro(p.avgPriceUsd) ?? 0,
      mark: micro(p.markPriceUsd),
      costUsd: micro(p.totalCostUsd) ?? 0,
      valueUsd: micro(p.valueUsd),
      pnlUsd: micro(p.pnlUsd),
      payoutUsd: micro(p.payoutUsd) ?? 0,
      status,
      result,
      claimable: p.claimable === true,
      closesAt: sec(mk.closeTime ?? ev.closeTime),
      category: String(ev.category ?? ""),
      isLive: ev.isLive === true,
      calendarKind: calendarKindFor(tags, eventTitle),
      url: `https://jup.ag/prediction/${encodeURIComponent(String(p.eventId ?? ""))}`,
    };
  });
}

export class PredictionSource {
  readonly http: HttpClient;
  private readonly now: () => number;
  constructor(opts: { fetchImpl?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}) {
    this.now = opts.now ?? Date.now;
    this.http = new HttpClient({ host: "api.jup.ag", fetchImpl: opts.fetchImpl, timeoutMs: 6000, retries: 2, maxEntries: 500, now: opts.now, sleep: opts.sleep });
  }

  /** Never throws: a failure or a geo block lands in the snapshot. */
  async positions(address: string, meter?: Meter): Promise<PredictionSnapshot> {
    const asOf = this.now();
    try {
      const positions = await this.http.json({
        url: `${JUP_PREDICTION_API}/positions?ownerPubkey=${encodeURIComponent(address)}`,
        ttlMs: 15_000,
        staleMs: 5 * 60_000,
        parse: parsePredictionPositions,
        meter,
      });
      const openValueUsd = positions.filter((p) => p.status === "open").reduce((a, p) => a + (p.valueUsd ?? 0), 0);
      return { address, positions, openValueUsd, asOf };
    } catch (e) {
      const geo = e instanceof UpstreamError && (e.status === 403 || e.status === 451);
      return { address, positions: [], openValueUsd: 0, asOf, error: e instanceof Error ? e.message : String(e), ...(geo ? { geoBlocked: true } : {}) };
    }
  }
}

let shared: PredictionSource | null = null;
export function predictionSource(): PredictionSource {
  shared ??= new PredictionSource();
  return shared;
}
