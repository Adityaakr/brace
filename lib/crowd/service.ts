/**
 * The crowd-odds service: the functions pages and routes call.
 *
 *   board({ topic?, source? })   → the Odds tab: every catalog question, by topic
 *   forKey(key, { source? })     → one question ("fed", "boe", "sol-week")
 *   forEvent(event)              → the questions that resolve on a calendar event
 *   touchLadders(asset)          → the crowd's "price touches K" ladders for an asset
 *
 * `source` selects: a single source ("jupiter"), "best" (first source in
 * CROWD_SOURCES order that answers; the default for forKey/forEvent) or "all"
 * (every enabled source, so the Fed card shows Jupiter next to Hyperliquid;
 * the default for board). Jupiter leads: it re-serves Polymarket's books on
 * Solana, so where it answers the Polymarket copy is dropped. Every source
 * here is odds data only; Brace's venues are World and Phoenix. Kalshi is
 * never called unless KALSHI_PUBLIC_DISPLAY=1 (off by default: its terms
 * bar public display without written consent).
 *
 * IO: one long-lived client per source per server instance (Fluid Compute
 * reuses instances), so the 60 s cache and request coalescing are shared by
 * every page and API call. A full board costs about 25 upstream calls cold
 * and 0 warm (docs/PERF.md, "Crowd odds").
 */
import { calendarEvents } from "@/lib/events";
import { mapLimit } from "@/lib/markets/http";
import { Meter } from "@/lib/markets/metrics";
import { registry } from "@/lib/markets/registry";
import type { SlateEventRef } from "@/lib/markets/venue";
import { CATALOG, catalogEntry, type CatalogEntry } from "./catalog";
import { crowdSources, kalshiPublicDisplay, type Env } from "./config";
import { HyperliquidSource } from "./hyperliquid";
import { JupiterSource } from "./jupiter";
import { KalshiCrowdSource, type EventResolver } from "./kalshi";
import { PolymarketSource } from "./polymarket";
import { SOURCE_LABEL, TOPIC_LABEL, TOPIC_ORDER, type CrowdBoard, type CrowdMarket, type CrowdSource, type CrowdSourceStatus, type CrowdTopic } from "./types";

export type SourcePick = CrowdSource | "best" | "all";

interface Reader {
  read(entry: CatalogEntry, meter?: Meter): Promise<CrowdMarket[]>;
}

export interface CrowdOptions {
  env?: Env;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Next calendar event of a kind, for Kalshi ticker derivation. Default: lib/events calendar. */
  resolveEvent?: EventResolver;
  /** Override readers (tests). */
  readers?: Partial<Record<CrowdSource, Reader>>;
}

/** Kinds of Brace calendar events that crowd questions resolve on, by EventDef.kind. */
const CALENDAR_KIND_ALIAS: Record<string, string> = { fomc: "fomc", "fomc-presser": "fomc" };

export class Crowd {
  readonly order: CrowdSource[];
  private readonly readers: Partial<Record<CrowdSource, Reader>>;
  private readonly now: () => number;
  private readonly env: Env;

  constructor(opts: CrowdOptions = {}) {
    this.env = opts.env ?? process.env;
    this.now = opts.now ?? Date.now;
    this.order = crowdSources(this.env);
    const io = { fetchImpl: opts.fetchImpl, now: this.now, sleep: opts.sleep };
    this.readers = {
      jupiter: new JupiterSource(io),
      polymarket: new PolymarketSource(io),
      hyperliquid: new HyperliquidSource(io),
      kalshi: new KalshiCrowdSource(registry().kalshi, opts.resolveEvent ?? defaultResolver(this.now), this.now),
      ...opts.readers,
    };
  }

  /** Source health for pages and the API. Kalshi is not even named unless its public display is on. */
  sources(): CrowdSourceStatus[] {
    const all: CrowdSource[] = ["jupiter", "polymarket", "hyperliquid", ...(kalshiPublicDisplay(this.env) ? (["kalshi"] as const) : [])];
    return all.map((s) => {
      const enabled = this.order.includes(s);
      const note = enabled ? undefined : "Not in CROWD_SOURCES.";
      return { source: s, label: SOURCE_LABEL[s], enabled, ...(note ? { note } : {}) };
    });
  }

  private pickOrder(pick: SourcePick): CrowdSource[] {
    if (pick === "best" || pick === "all") return this.order;
    return this.order.includes(pick) ? [pick] : [];
  }

  /** Read one catalog entry from the chosen source(s). Failures of one source never fail the entry. */
  async entry(entry: CatalogEntry, pick: SourcePick = "best", meter = new Meter()): Promise<CrowdMarket[]> {
    const order = this.pickOrder(pick).filter((s) => hasRef(entry, s));
    if (pick === "all") {
      const all = await Promise.all(order.map((s) => this.readers[s]!.read(entry, meter).catch(() => [] as CrowdMarket[])));
      // Jupiter re-serves Polymarket's book: when it answers, the same book is not listed twice.
      const jup = order.indexOf("jupiter");
      const dropPoly = jup >= 0 && all[jup].length > 0;
      return all.flatMap((r, i) => (dropPoly && order[i] === "polymarket" ? [] : r));
    }
    for (const s of order) {
      const r = await this.readers[s]!.read(entry, meter).catch(() => [] as CrowdMarket[]);
      if (r.length) return r;
    }
    return [];
  }

  async forKey(key: string, opts: { source?: SourcePick; meter?: Meter } = {}): Promise<CrowdMarket[]> {
    const e = catalogEntry(key);
    return e ? this.entry(e, opts.source ?? "best", opts.meter) : [];
  }

  /** Questions resolving on a calendar event: same kind, closing within 3 days of the release. */
  async forEvent(ev: { kind: string; releaseAt: number; symbol?: string }, opts: { source?: SourcePick; meter?: Meter } = {}): Promise<CrowdMarket[]> {
    const kind = CALENDAR_KIND_ALIAS[ev.kind] ?? ev.kind;
    const entries = CATALOG.filter((e) => e.calendarKind === kind && (!ev.symbol || !e.underlying || e.underlying === ev.symbol));
    const lists = await mapLimit(entries, 4, (e) => this.entry(e, opts.source ?? "best", opts.meter));
    return lists.flat().filter((m) => m.closesAt === null || Math.abs(m.closesAt - ev.releaseAt) <= 3 * 86_400_000);
  }

  /** Every touch ladder the crowd prices on an asset ("SOL"), soonest expiry first. */
  async touchLadders(asset: string, opts: { meter?: Meter } = {}): Promise<CrowdMarket[]> {
    const entries = CATALOG.filter((e) => e.underlying === asset.toUpperCase() && e.topic === "crypto-targets");
    const lists = await mapLimit(entries, 4, (e) => this.entry(e, "all", opts.meter));
    return lists
      .flat()
      .filter((m) => m.shape === "touch")
      .sort((a, b) => (a.closesAt ?? Infinity) - (b.closesAt ?? Infinity));
  }

  async board(opts: { topic?: CrowdTopic; source?: SourcePick } = {}): Promise<CrowdBoard> {
    const meter = new Meter();
    const entries = CATALOG.filter((e) => !opts.topic || e.topic === opts.topic);
    const results = await mapLimit(entries, 6, (e) => this.entry(e, opts.source ?? "all", meter));
    const byTopic = new Map<CrowdTopic, CrowdMarket[]>();
    const missing: string[] = [];
    entries.forEach((e, i) => {
      if (!results[i].length) missing.push(e.key);
      byTopic.set(e.topic, [...(byTopic.get(e.topic) ?? []), ...results[i]]);
    });
    return {
      asOf: this.now(),
      sections: TOPIC_ORDER.filter((t) => byTopic.get(t)?.length).map((t) => ({ topic: t, label: TOPIC_LABEL[t], markets: byTopic.get(t)! })),
      sources: this.sources(),
      cost: meter.summary(),
      missing,
    };
  }
}

function hasRef(e: CatalogEntry, s: CrowdSource): boolean {
  return s === "jupiter" ? !!e.jupiter : s === "polymarket" ? !!e.polymarket : s === "hyperliquid" ? !!e.hyperliquid : s === "kalshi" ? !!e.kalshi : false;
}

/** Next jobs / CPI / Fed release from the Brace calendar. */
function defaultResolver(now: () => number): EventResolver {
  return (kind) => {
    const t = now();
    const ev = calendarEvents({ from: t - 2 * 3600_000, kinds: [kind] })[0];
    return ev ? { id: ev.id, kind: ev.kind, releaseAt: ev.releaseAt, title: ev.title } satisfies SlateEventRef : null;
  };
}

let shared: Crowd | null = null;

/** The process-wide crowd service. */
export function crowd(): Crowd {
  shared ??= new Crowd();
  return shared;
}
