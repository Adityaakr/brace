/** Client-side candles: bar shape for the chart, WS frame parsing, local-time shifting. */

export type ChartTf = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";
export const CHART_TFS: ChartTf[] = ["1m", "5m", "15m", "1h", "4h", "1d"];
/** Default chart timeframe on first paint (the server sends these bars with the page). */
export const DEFAULT_TF: ChartTf = "15m";
export const TF_SEC: Record<ChartTf, number> = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14_400, "1d": 86_400 };

export interface Bar {
  /** Bar open, UTC seconds. */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  mo: number;
  mh: number;
  ml: number;
  mc: number;
  v: number;
}

/** Rows from /api/v1/markets/{sym}/candles (t in ms). */
export function barsFromApi(rows: unknown): Bar[] {
  if (!Array.isArray(rows)) return [];
  const out: Bar[] = [];
  for (const r of rows as Record<string, number>[]) {
    const t = Math.floor(Number(r.t) / 1000);
    if (!Number.isFinite(t) || !(r.c! > 0)) continue;
    out.push({ t, o: r.o!, h: r.h!, l: r.l!, c: r.c!, mo: r.markO ?? r.o!, mh: r.markH ?? r.h!, ml: r.markL ?? r.l!, mc: r.markC ?? r.c!, v: r.v ?? 0 });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** A Phoenix `candle` WS frame. */
export function barFromFrame(m: Record<string, unknown>): Bar | null {
  const c = m.candle as Record<string, number> | undefined;
  if (!c || !(c.close! > 0) || !Number.isFinite(c.time)) return null;
  return {
    t: c.time!,
    o: c.open!,
    h: c.high!,
    l: c.low!,
    c: c.close!,
    mo: c.markOpen ?? c.open!,
    mh: c.markHigh ?? c.high!,
    ml: c.markLow ?? c.low!,
    mc: c.markClose ?? c.close!,
    v: c.volume ?? 0,
  };
}

/** lightweight-charts draws UTC; shift so the axis reads in the viewer's local time. */
export function localSec(utcSec: number): number {
  return utcSec - new Date(utcSec * 1000).getTimezoneOffset() * 60;
}

/**
 * Where a time falls on the bar index axis: inside the data by binary search
 * (gaps allowed), past the last bar by extrapolating whole bars, so upcoming
 * releases can be drawn in the chart's right margin.
 */
export function logicalOf(bars: readonly Pick<Bar, "t">[], utcSec: number, step: number): number | null {
  if (!bars.length) return null;
  const last = bars.length - 1;
  if (utcSec >= bars[last]!.t) return last + (utcSec - bars[last]!.t) / step;
  if (utcSec < bars[0]!.t) return (utcSec - bars[0]!.t) / step;
  let lo = 0;
  let hi = last;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (bars[mid]!.t <= utcSec) lo = mid;
    else hi = mid - 1;
  }
  const next = bars[lo + 1];
  const span = next ? next.t - bars[lo]!.t : step;
  return lo + Math.min(1, (utcSec - bars[lo]!.t) / span);
}
