/**
 * Hourly mark-price history for one Phoenix market, for the market page's
 * chart (`GET /v1/candles_v2/{symbol}?timeframe=1h`, no key). Phoenix
 * liquidates on mark, so the chart uses mark candles. One call covers the
 * chart's 45 days (1,080 bars, ~110 KB); cached 5 minutes per symbol.
 */
import { fetchJson } from "@/lib/receipts/io";
import { PHOENIX_API } from "./api";
import { memoByKey } from "./cache";

/** [epoch ms, mark close, mark low, mark high] */
export type HourBar = [number, number, number, number];

interface RawBar {
  time: number;
  markClose?: number;
  markLow?: number;
  markHigh?: number;
  close?: number;
  low?: number;
  high?: number;
}

const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

/** Keep bars with a usable mark (falling back to trade prices), oldest first. Pure. */
export function parseHourBars(raw: RawBar[]): HourBar[] {
  const out: HourBar[] = [];
  for (const b of raw) {
    const c = fin(b.markClose) ? b.markClose : b.close;
    if (typeof b.time !== "number" || !Number.isFinite(b.time) || !fin(c)) continue;
    const lo = fin(b.markLow) ? b.markLow : fin(b.low) ? b.low : c;
    const hi = fin(b.markHigh) ? b.markHigh : fin(b.high) ? b.high : c;
    out.push([b.time, c, Math.min(lo, c), Math.max(hi, c)]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/**
 * Largest move from the last close before `at` over the bars that overlap
 * [at, at + windowMs], as a signed fraction. A bar stamped t covers [t, t + 1h). Pure.
 */
export function moveAfter(bars: HourBar[], at: number, windowMs = 3600_000): number | null {
  const before = bars.filter((b) => b[0] + 3600_000 <= at).at(-1);
  if (!before) return null;
  const after = bars.filter((b) => b[0] + 3600_000 > at && b[0] < at + windowMs);
  if (!after.length) return null;
  const p0 = before[1];
  let best = 0;
  for (const [, , lo, hi] of after) {
    for (const v of [lo, hi]) {
      const m = (v - p0) / p0;
      if (Math.abs(m) > Math.abs(best)) best = m;
    }
  }
  return best;
}

export const HISTORY_DAYS = 45;
const HOUR = 3600_000;

const byKey = memoByKey(
  async (symbol: string) => {
    const to = Math.floor(Date.now() / HOUR) * HOUR + HOUR;
    const from = to - HISTORY_DAYS * 24 * HOUR;
    const body = await fetchJson<{ bars?: RawBar[] }>(
      `${PHOENIX_API}/v1/candles_v2/${encodeURIComponent(symbol)}?timeframe=1h&from=${from}&to=${to}&limit=2000`,
      { timeoutMs: 6_000, retries: 1 },
    );
    return parseHourBars(body.bars ?? []);
  },
  5 * 60_000,
  200,
  Date.now,
  { staleOnError: () => true, maxStaleMs: 6 * HOUR },
);

/** Hourly mark history, or null when Phoenix is unavailable. Never throws. */
export async function getHourBars(symbol: string): Promise<HourBar[] | null> {
  try {
    return await byKey.get(symbol);
  } catch {
    return null;
  }
}
