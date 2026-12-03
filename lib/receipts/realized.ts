/**
 * Realized price paths for a receipt window, from Phoenix 1-minute candles.
 *
 * Phoenix liquidates on mark price, so the path uses the candles' mark
 * high/low (`markHigh`/`markLow`), not trade prices. One request per symbol
 * covers a 90-minute window (the endpoint returns up to 10,000 bars).
 */
import { fetchJson, type IoStats } from "./io";

export const PHOENIX_API = "https://perp-api.phoenix.trade";

export interface CandleBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  markOpen: number;
  markHigh: number;
  markLow: number;
  markClose: number;
  isFinal?: boolean;
}

interface CandlesResponse {
  bars: CandleBar[];
  page?: { hasMore?: boolean; nextCursor?: string };
}

export interface RealizedPath {
  symbol: string;
  source: "phoenix-candles-1m-mark";
  start: string;
  end: string;
  /** Mark price at the open of the window. */
  startMark: number;
  low: number;
  lowAt: string;
  high: number;
  highAt: string;
  close: number;
  /** Largest fall from the window's opening mark, as a fraction (0.021 = 2.1%). */
  maxDownPct: number;
  /** Largest rise from the window's opening mark, as a fraction. */
  maxUpPct: number;
  /** Bars received vs minutes in the window; below ~0.9 the receipt says so. */
  coverage: number;
  /** Compact path for charts: one [minuteOffset, markLow, markHigh] per bar. */
  bars: Array<[number, number, number]>;
}

export async function fetchCandles(
  symbol: string,
  fromMs: number,
  toMs: number,
  opts: { stats?: IoStats; fetchImpl?: typeof fetch; base?: string } = {},
): Promise<CandleBar[]> {
  const base = opts.base ?? PHOENIX_API;
  const bars: CandleBar[] = [];
  let url =
    `${base}/v1/candles_v2/${encodeURIComponent(symbol)}?timeframe=1m` +
    `&from=${fromMs}&to=${toMs}&limit=10000&includePartial=false`;
  // A 90-minute window is one page; the loop is a guard for long windows.
  for (let page = 0; page < 10; page++) {
    const res = await fetchJson<CandlesResponse>(url, { stats: opts.stats, fetchImpl: opts.fetchImpl });
    bars.push(...(res.bars ?? []));
    const cursor = res.page?.hasMore ? res.page.nextCursor : undefined;
    if (!cursor) break;
    url = `${base}/v1/candles_v2/${encodeURIComponent(symbol)}?cursor=${encodeURIComponent(cursor)}`;
  }
  return bars;
}

/** Summarise bars into the receipt's realized path. Pure. */
export function summarisePath(
  symbol: string,
  bars: readonly CandleBar[],
  fromMs: number,
  toMs: number,
): RealizedPath | null {
  const inWindow = bars
    .filter((b) => b.time >= fromMs && b.time < toMs && isNum(b.markLow) && isNum(b.markHigh))
    .sort((a, b) => a.time - b.time);
  if (inWindow.length === 0) return null;
  const first = inWindow[0] as CandleBar;
  const last = inWindow[inWindow.length - 1] as CandleBar;
  const startMark = isNum(first.markOpen) ? first.markOpen : first.markClose;
  let low = Infinity;
  let high = -Infinity;
  let lowAt = first.time;
  let highAt = first.time;
  const compact: Array<[number, number, number]> = [];
  for (const b of inWindow) {
    if (b.markLow < low) {
      low = b.markLow;
      lowAt = b.time;
    }
    if (b.markHigh > high) {
      high = b.markHigh;
      highAt = b.time;
    }
    compact.push([Math.round((b.time - fromMs) / 60_000), b.markLow, b.markHigh]);
  }
  const minutes = Math.max(1, Math.round((toMs - fromMs) / 60_000));
  return {
    symbol,
    source: "phoenix-candles-1m-mark",
    start: new Date(fromMs).toISOString(),
    end: new Date(toMs).toISOString(),
    startMark,
    low,
    lowAt: new Date(lowAt).toISOString(),
    high,
    highAt: new Date(highAt).toISOString(),
    close: isNum(last.markClose) ? last.markClose : last.close,
    maxDownPct: startMark > 0 ? Math.max(0, (startMark - low) / startMark) : 0,
    maxUpPct: startMark > 0 ? Math.max(0, (high - startMark) / startMark) : 0,
    coverage: Math.min(1, inWindow.length / minutes),
    bars: compact,
  };
}

/**
 * Did the path touch a liquidation level? Longs are liquidated when mark
 * falls to the level, shorts when it rises to it. Returns the first minute
 * offset of the touch, or null.
 */
export function firstTouch(path: RealizedPath, side: "long" | "short", level: number): number | null {
  if (!(level > 0)) return null;
  for (const [minute, lo, hi] of path.bars) {
    if (side === "long" ? lo <= level : hi >= level) return minute;
  }
  return null;
}

function isNum(x: unknown): x is number {
  return typeof x === "number" && Number.isFinite(x);
}
