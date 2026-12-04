/**
 * Public market data for the trading terminal: candles (any Phoenix
 * timeframe), recent trades and the L2 book. All no-key Phoenix REST,
 * coalesced and cached per instance, routed through the shared per-host rate
 * limiter (lib/receipts/io), and served stale on transient errors.
 *
 *   candles  GET /v1/candles_v2/{symbol}?timeframe&from&to&limit   (≤ 10,000 bars)
 *   trades   GET /v1/trades/{symbol}/fills?limit                    (≤ 1,000)
 *   book     GET /v1/view/orderbook/{symbol}   (via lib/trade's fetcher: 1.5 s cache, last-good fallback)
 */
import { fetchJson } from "@/lib/receipts/io";
import { orderbook as tradeOrderbook } from "@/lib/trade/server/phoenix";
import { readTradeConfig } from "@/lib/trade/config";
import type { Orderbook } from "@/lib/trade/types";
import { PHOENIX_API } from "./api";
import { memoByKey } from "./cache";
import { isTransient } from "./trader";

export const TIMEFRAMES = ["1s", "5s", "1m", "5m", "15m", "30m", "1h", "4h", "1d"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  "1s": 1_000,
  "5s": 5_000,
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "30m": 1_800_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

export const MAX_CANDLES = 10_000;
export const DEFAULT_CANDLES = 500;

/** One bar. Trade OHLC plus mark OHLC (Phoenix liquidates on mark). */
export interface Candle {
  /** Bar open, epoch ms. */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  markO: number;
  markH: number;
  markL: number;
  markC: number;
  /** Base volume. */
  v: number;
  /** Quote (USD) volume. */
  vq: number;
  trades: number;
  /** False for the still-forming last bar. */
  final: boolean;
}

interface RawBar {
  time: number;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  markOpen?: number;
  markHigh?: number;
  markLow?: number;
  markClose?: number;
  volume?: number;
  volumeQuote?: number;
  tradeCount?: number;
  isFinal?: boolean;
}

const pos = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;
const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);

/** Bars with a usable price, oldest first; trade OHLC falls back to mark and vice versa. Pure. */
export function parseCandles(raw: RawBar[]): Candle[] {
  const out: Candle[] = [];
  for (const b of raw) {
    if (typeof b.time !== "number" || !Number.isFinite(b.time)) continue;
    const mc = pos(b.markClose) ? b.markClose : pos(b.close) ? b.close : null;
    const c = pos(b.close) ? b.close : mc;
    if (mc === null || c === null) continue;
    const pick = (a: unknown, fb: number) => (pos(a) ? a : fb);
    const o = pick(b.open, c);
    const markO = pick(b.markOpen, mc);
    out.push({
      t: b.time,
      o,
      h: Math.max(pick(b.high, c), o, c),
      l: Math.min(pick(b.low, c), o, c),
      c,
      markO,
      markH: Math.max(pick(b.markHigh, mc), markO, mc),
      markL: Math.min(pick(b.markLow, mc), markO, mc),
      markC: mc,
      v: num(b.volume),
      vq: num(b.volumeQuote),
      trades: num(b.tradeCount),
      final: b.isFinal !== false,
    });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Cache life per timeframe: short bars change fast, the forming bar most of all. */
function candleTtl(tf: Timeframe): number {
  return Math.min(60_000, Math.max(1_000, TIMEFRAME_MS[tf] / 6));
}

async function loadCandles(key: string): Promise<Candle[]> {
  const [symbol, tf, from, to, limit] = key.split("|") as [string, Timeframe, string, string, string];
  const url = `${PHOENIX_API}/v1/candles_v2/${encodeURIComponent(symbol)}?timeframe=${tf}&from=${from}&to=${to}&limit=${limit}&includePartial=true`;
  const body = await fetchJson<{ bars?: RawBar[] }>(url, { timeoutMs: 8_000, retries: 2 });
  return parseCandles(body.bars ?? []);
}

/** One cache per timeframe, each with its own lifetime. */
const candleMemos = new Map<Timeframe, ReturnType<typeof memoByKey<Candle[]>>>();
function candleMemo(tf: Timeframe) {
  let m = candleMemos.get(tf);
  if (!m) {
    m = memoByKey(loadCandles, candleTtl(tf), 200, Date.now, { staleOnError: isTransient, maxStaleMs: 120_000 });
    candleMemos.set(tf, m);
  }
  return m;
}

export interface CandleQuery {
  timeframe?: Timeframe;
  /** Epoch ms, inclusive. Default: `limit` bars before `to`. */
  from?: number;
  /** Epoch ms. Default: now. */
  to?: number;
  limit?: number;
}

/**
 * Candles for one market. The window is aligned to the timeframe so that
 * concurrent and repeated requests ("the last 500 1m bars") share one
 * upstream call per cache period.
 */
export async function getCandles(symbol: string, q: CandleQuery = {}, now = Date.now()): Promise<Candle[]> {
  const tf = q.timeframe ?? "1h";
  const step = TIMEFRAME_MS[tf];
  const ttl = candleTtl(tf);
  const limit = Math.max(1, Math.min(MAX_CANDLES, Math.floor(q.limit ?? DEFAULT_CANDLES)));
  // Align `to` up to the cache period (open-ended "now" requests coalesce) and `from` down to a bar.
  const to = q.to ?? Math.ceil(now / ttl) * ttl;
  const from = Math.floor((q.from ?? to - limit * step) / step) * step;
  return candleMemo(tf).get([symbol.toUpperCase(), tf, from, to, limit].join("|"));
}

/** One fill. `side` is the taker's: buy lifted an ask, sell hit a bid. */
export interface Trade {
  at: number;
  price: number;
  size: number;
  notional: number;
  side: "buy" | "sell";
  signature: string;
  type: string;
}

interface RawFill {
  baseQty: string;
  quoteQty: string;
  price: string;
  timestamp: string;
  transactionSignature: string;
  instructionType?: string;
}

/** Newest first. Pure. */
export function parseFills(raw: RawFill[]): Trade[] {
  const out: Trade[] = [];
  for (const f of raw) {
    const base = Number(f.baseQty);
    const price = Number(f.price);
    const at = Date.parse(f.timestamp);
    if (!Number.isFinite(base) || base === 0 || !(price > 0) || !Number.isFinite(at)) continue;
    const size = Math.abs(base);
    out.push({
      at,
      price,
      size,
      notional: Math.abs(Number(f.quoteQty)) || size * price,
      side: base > 0 ? "buy" : "sell",
      signature: f.transactionSignature,
      type: f.instructionType ?? "unknown",
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

const fillsMemo = memoByKey(
  async (key) => {
    const [symbol, limit] = key.split("|") as [string, string];
    const body = await fetchJson<{ data?: RawFill[] }>(
      `${PHOENIX_API}/v1/trades/${encodeURIComponent(symbol)}/fills?limit=${limit}`,
      { timeoutMs: 6_000, retries: 2 },
    );
    return parseFills(body.data ?? []);
  },
  2_000,
  300,
  Date.now,
  { staleOnError: isTransient, maxStaleMs: 60_000 },
);

/** The latest trades for one market, newest first (cached 2 s). */
export function getTrades(symbol: string, limit = 100): Promise<Trade[]> {
  const n = Math.max(1, Math.min(1000, Math.floor(limit)));
  return fillsMemo.get(`${symbol.toUpperCase()}|${n}`);
}

/** L2 book (price, size) levels, best first; `depth` levels per side. */
export async function getOrderbook(symbol: string, depth = 50): Promise<Orderbook & { spread: number | null }> {
  const book = await tradeOrderbook(readTradeConfig(), symbol.toUpperCase());
  const d = Math.max(1, Math.min(500, Math.floor(depth)));
  const bids = book.bids.slice(0, d);
  const asks = book.asks.slice(0, d);
  const tidy = (x: number | null) => (x === null ? null : Number(x.toPrecision(12)));
  const spread = bids.length && asks.length ? tidy(asks[0]![0] - bids[0]![0]) : null;
  return { ...book, bids, asks, mid: tidy(book.mid), spread };
}
