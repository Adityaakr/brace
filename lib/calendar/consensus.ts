/**
 * This week's consensus and prior prints, overlaid from Forex Factory's public
 * weekly JSON (nfs.faireconomy.media, no key). It only covers the current
 * week, has no published terms, and is reported to allow about 2 requests per
 * 5 minutes, so it is read server-side at most once an hour and only for the
 * forecast/previous columns: dates always come from the publishers.
 */
import { HttpClient } from "@/lib/markets/http";
import type { Meter } from "@/lib/markets/metrics";
import type { CalendarKind, CalendarRow } from "./types";

export const FF_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";

export interface FfEvent {
  title: string;
  country: string;
  at: number;
  impact: string;
  forecast: string;
  previous: string;
}

export function parseFf(raw: unknown): FfEvent[] {
  if (!Array.isArray(raw)) throw new Error("expected an array");
  return raw
    .map((e) => {
      const r = e as Record<string, unknown>;
      return {
        title: String(r.title ?? ""),
        country: String(r.country ?? ""),
        at: Date.parse(String(r.date ?? "")),
        impact: String(r.impact ?? ""),
        forecast: String(r.forecast ?? ""),
        previous: String(r.previous ?? ""),
      };
    })
    .filter((e) => Number.isFinite(e.at));
}

/** Which Forex Factory line carries the headline number for a calendar kind. */
const MATCH: Partial<Record<CalendarKind, { country: string; title: RegExp }>> = {
  jobs: { country: "USD", title: /^Non-Farm Employment Change$/ },
  cpi: { country: "USD", title: /^CPI m\/m$/ },
  ppi: { country: "USD", title: /^PPI m\/m$/ },
  pce: { country: "USD", title: /^Core PCE Price Index m\/m$/ },
  "retail-sales": { country: "USD", title: /^Retail Sales m\/m$/ },
  claims: { country: "USD", title: /^Unemployment Claims$/ },
  gdp: { country: "USD", title: /^Final GDP q\/q$|^GDP q\/q$/ },
  sentiment: { country: "USD", title: /UoM Consumer Sentiment/ },
  ism: { country: "USD", title: /^ISM (Manufacturing|Services) PMI$/ },
  jolts: { country: "USD", title: /^JOLTS Job Openings$/ },
  fomc: { country: "USD", title: /^Federal Funds Rate$/ },
  boe: { country: "GBP", title: /^Official Bank Rate$/ },
  ecb: { country: "EUR", title: /^Main Refinancing Rate$/ },
  boj: { country: "JPY", title: /^BOJ Policy Rate$/ },
  snb: { country: "CHF", title: /^SNB Policy Rate$/ },
  boc: { country: "CAD", title: /^Overnight Rate$/ },
};

/** Rows with `consensus`/`prior` filled where this week's Forex Factory lists them (same day, ±90 min). */
export function overlayConsensus(rows: CalendarRow[], ff: FfEvent[]): CalendarRow[] {
  return rows.map((r) => {
    const m = MATCH[r.kind];
    if (!m) return r;
    const hit = ff.find((e) => e.country === m.country && m.title.test(e.title) && Math.abs(e.at - r.at) <= 90 * 60_000);
    if (!hit || (!hit.forecast && !hit.previous)) return r;
    return { ...r, ...(hit.forecast ? { consensus: hit.forecast } : {}), ...(hit.previous ? { prior: hit.previous } : {}) };
  });
}

export class ConsensusSource {
  readonly http: HttpClient;
  constructor(opts: { fetchImpl?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}) {
    this.http = new HttpClient({ host: "nfs.faireconomy.media", fetchImpl: opts.fetchImpl, timeoutMs: 6000, retries: 1, maxEntries: 4, now: opts.now, sleep: opts.sleep });
  }

  /** This week's lines; [] when the feed is down (the overlay is optional). */
  async week(meter?: Meter): Promise<FfEvent[]> {
    try {
      return await this.http.json({ url: FF_URL, ttlMs: 3600_000, staleMs: 24 * 3600_000, parse: parseFf, meter });
    } catch {
      return [];
    }
  }
}

let shared: ConsensusSource | null = null;
export function consensusSource(): ConsensusSource {
  shared ??= new ConsensusSource();
  return shared;
}
