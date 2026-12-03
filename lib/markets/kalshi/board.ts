/**
 * The prediction-market board: a short, curated list of Kalshi series that
 * price the events Brace's slate cares about (the Fed path, inflation, jobs,
 * crypto ranges, game day), read from Kalshi's public REST API with no key.
 *
 * One request per series (`/events?series_ticker=…&with_nested_markets=true`),
 * at most three in flight and under the shared 4 req/s Kalshi limiter, cached
 * 60 s per instance. A series that fails is dropped, never the board.
 *
 * Each event is reduced to a few readable lines:
 *  - mutually exclusive events (Fed decision, a game): outcomes by price;
 *  - cumulative ladders ("Above 50,000"): the market-implied median and the
 *    strikes either side of it.
 */
import { fetchJson, mapLimit } from "@/lib/receipts/io";
import { memo } from "@/lib/phoenix/cache";
import { KALSHI_BASE } from "./provider";

export type BoardGroup = "rates" | "inflation" | "jobs" | "crypto" | "sports";

export interface BoardSeries {
  series: string;
  group: BoardGroup;
  /** How many open events of the series to show (nearest first). */
  take: number;
  /** Units for ladder strikes, e.g. "jobs", "%", "$". */
  unit?: string;
}

export const BOARD_SERIES: BoardSeries[] = [
  { series: "KXFEDDECISION", group: "rates", take: 2 },
  { series: "KXRATECUTCOUNT", group: "rates", take: 1 },
  { series: "KXCPI", group: "inflation", take: 1, unit: "%" },
  { series: "KXPAYROLLS", group: "jobs", take: 1, unit: "jobs" },
  { series: "KXU3", group: "jobs", take: 1, unit: "%" },
  { series: "KXJOBLESSCLAIMS", group: "jobs", take: 1, unit: "claims" },
  { series: "KXBTCMAXY", group: "crypto", take: 1, unit: "$" },
  { series: "KXSOLMAXMON", group: "crypto", take: 1, unit: "$" },
  { series: "KXNFLGAME", group: "sports", take: 4 },
];

export const GROUP_LABEL: Record<BoardGroup, string> = {
  rates: "Rates",
  inflation: "Inflation",
  jobs: "Jobs",
  crypto: "Crypto",
  sports: "Game day",
};

interface RawMarket {
  ticker: string;
  yes_sub_title?: string;
  strike_type?: string;
  floor_strike?: number;
  yes_bid_dollars?: string;
  yes_ask_dollars?: string;
  last_price_dollars?: string;
  volume_fp?: string;
  volume_24h_fp?: string;
  open_interest_fp?: string;
  close_time?: string;
  status?: string;
}
interface RawEvent {
  event_ticker: string;
  series_ticker: string;
  title: string;
  sub_title?: string;
  mutually_exclusive?: boolean;
  strike_date?: string | null;
  markets?: RawMarket[];
}

export interface BoardLine {
  label: string;
  /** Market-implied probability, 0..1. */
  p: number;
}

export interface BoardEvent {
  ticker: string;
  series: string;
  group: BoardGroup;
  title: string;
  subtitle?: string;
  kind: "outcomes" | "ladder";
  lines: BoardLine[];
  /** For ladders: the strike where the market crosses 50%, formatted. */
  median?: string;
  /** Contracts traded, all time. */
  volume: number;
  closesAt: string | null;
  url: string;
}

const n = (s: string | undefined) => {
  const v = Number(s);
  return Number.isFinite(v) ? v : 0;
};

/** Mid of a live two-sided quote, else the last trade. */
export function priceOf(m: RawMarket): number | null {
  const bid = n(m.yes_bid_dollars);
  const ask = n(m.yes_ask_dollars);
  if (bid > 0 && ask > 0 && ask >= bid) return (bid + ask) / 2;
  const last = n(m.last_price_dollars);
  return last > 0 ? last : null;
}

function fmtStrike(v: number, unit?: string): string {
  if (unit === "$") return `$${v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (unit === "%") return `${v}%`;
  if (Math.abs(v) >= 1000) return `${(v / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}k`;
  return String(v);
}

/** Reduce one Kalshi event to board lines. Returns null when nothing is priced. */
export function summarize(ev: RawEvent, cfg: BoardSeries): BoardEvent | null {
  const markets = (ev.markets ?? []).filter((m) => m.status === undefined || m.status === "active" || m.status === "open");
  const volume = markets.reduce((a, m) => a + n(m.volume_fp), 0);
  const closesAt = markets.map((m) => m.close_time).filter(Boolean).sort()[0] ?? ev.strike_date ?? null;
  const base = {
    ticker: ev.event_ticker,
    series: ev.series_ticker,
    group: cfg.group,
    title: ev.title,
    subtitle: ev.sub_title || undefined,
    volume,
    closesAt,
    url: `https://kalshi.com/markets/${ev.series_ticker.toLowerCase()}`,
  };
  const ladder = !ev.mutually_exclusive && markets.length > 1 && markets.every((m) => typeof m.floor_strike === "number");
  if (ladder) {
    const pts = markets
      .map((m) => ({ k: m.floor_strike as number, p: priceOf(m), label: m.yes_sub_title ?? String(m.floor_strike) }))
      .filter((x): x is { k: number; p: number; label: string } => x.p !== null)
      .sort((a, b) => a.k - b.k);
    if (pts.length < 2) return null;
    // P(above k) falls with k: the median is the first strike priced under 50%.
    let i = pts.findIndex((x) => x.p < 0.5);
    if (i === -1) i = pts.length - 1;
    if (i === 0) i = 1;
    const lo = pts[i - 1]!;
    const hi = pts[i]!;
    const t = lo.p === hi.p ? 0.5 : (lo.p - 0.5) / (lo.p - hi.p);
    const median = lo.k + Math.min(1, Math.max(0, t)) * (hi.k - lo.k);
    const around = pts.slice(Math.max(0, i - 2), Math.min(pts.length, i + 1));
    return {
      ...base,
      kind: "ladder",
      median: fmtStrike(Math.round(median * 100) / 100, cfg.unit),
      lines: around.map((x) => ({ label: x.label, p: x.p })),
    };
  }
  const lines = markets
    .map((m) => ({ label: m.yes_sub_title ?? m.ticker, p: priceOf(m) }))
    .filter((x): x is BoardLine => x.p !== null)
    .sort((a, b) => b.p - a.p)
    .slice(0, 3);
  if (!lines.length) return null;
  return { ...base, kind: "outcomes", lines };
}

async function loadSeries(cfg: BoardSeries): Promise<BoardEvent[]> {
  const res = await fetchJson<{ events?: RawEvent[] }>(
    `${KALSHI_BASE}/events?series_ticker=${cfg.series}&status=open&with_nested_markets=true&limit=${Math.max(cfg.take * 2, 4)}`,
    { timeoutMs: 6_000, retries: 1 },
  );
  const events = (res.events ?? [])
    .map((e) => summarize(e, cfg))
    .filter((e): e is BoardEvent => e !== null)
    .sort((a, b) => (a.closesAt ?? "9").localeCompare(b.closesAt ?? "9"));
  return events.slice(0, cfg.take);
}

export interface PredictionBoard {
  at: number;
  events: BoardEvent[];
  /** Series that did not answer this time. */
  missing: string[];
}

export async function loadBoard(series: BoardSeries[] = BOARD_SERIES): Promise<PredictionBoard> {
  const results = await mapLimit(series, 3, loadSeries);
  const events: BoardEvent[] = [];
  const missing: string[] = [];
  results.forEach((r, i) => (r.ok ? events.push(...r.value) : missing.push(series[i]!.series)));
  if (!events.length) throw new Error("Kalshi board: no series answered");
  return { at: Date.now(), events, missing };
}

/** Fill series that failed this time from the last good board, so one slow series doesn't blank its card for a minute. Pure. */
export function mergeMissing(next: PredictionBoard, prev: PredictionBoard | undefined): PredictionBoard {
  if (!prev || !next.missing.length) return next;
  const carried = prev.events.filter((e) => next.missing.includes(e.series));
  const still = next.missing.filter((sr) => !carried.some((e) => e.series === sr));
  return { ...next, events: [...next.events, ...carried], missing: still };
}

const boardMemo = memo(async (): Promise<PredictionBoard> => mergeMissing(await loadBoard(), boardMemo.peek()), 60_000);

/** The board, cached 60 s; the last good copy on failure; null if Kalshi never answered. Never throws. */
export async function getPredictionBoard(): Promise<PredictionBoard | null> {
  try {
    return await boardMemo.get();
  } catch {
    return boardMemo.peek() ?? null;
  }
}
