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

/** How far ahead the chart's time axis runs, so upcoming releases have coordinates. */
export const FUTURE_DAYS = 14;
/** Bars of history the chart opens on. */
export const FIT_HISTORY = 140;
/** A release more than this many history-widths ahead opens as an edge chip rather than squeezing the candles. */
const FIT_AHEAD_RATIO = 2;
/**
 * Bars past the last candle the chart can show a release at. lightweight-charts
 * clamps scrolling to about one screen right of the last real bar (whitespace
 * does not count), so a release further out needs a coarser timeframe.
 */
export const FIT_AHEAD_BARS = FIT_AHEAD_RATIO * FIT_HISTORY;

/**
 * The finest timeframe, from `tfs`, on which a moment `aheadSec` after the last
 * bar fits the chart's reach (FIT_AHEAD_BARS); null when none does.
 */
export function tfReaching(aheadSec: number, tfs: readonly ChartTf[] = CHART_TFS): ChartTf | null {
  for (const t of tfs) if (Math.ceil(Math.max(0, aheadSec) / TF_SEC[t]) + Math.max(6, Math.round(FIT_HISTORY / 20)) <= FIT_AHEAD_BARS) return t;
  return null;
}

/**
 * Whitespace bar times (UTC seconds) from the bar after `lastT` to `FUTURE_DAYS`
 * ahead of `nowSec`, on the timeframe's grid: a hidden series carries them so
 * the time axis extends into the future while the candle series keeps
 * streaming with update().
 */
export function futureTimes(lastT: number, step: number, nowSec: number, days = FUTURE_DAYS): number[] {
  const end = Math.max(lastT, nowSec) + days * 86_400;
  const n = Math.max(0, Math.floor((end - lastT) / step));
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) out[i] = lastT + (i + 1) * step;
  return out;
}

/**
 * The logical range the chart opens on: the last FIT_HISTORY bars plus room
 * through the end of the next release's window when that fits within
 * FIT_AHEAD_RATIO history-widths; otherwise a short margin (the release then
 * shows as an edge chip that zooms to it).
 */
export function fitRange(n: number, lastT: number, step: number, nextEndSec: number | null): { from: number; to: number; nextInView: boolean } {
  const hist = Math.min(FIT_HISTORY, n);
  const from = Math.max(0, n - hist);
  const margin = Math.max(14, Math.round(hist / 10));
  if (nextEndSec === null || !(nextEndSec > lastT)) return { from, to: n + margin, nextInView: false };
  const ahead = Math.ceil((nextEndSec - lastT) / step) + Math.max(6, Math.round(hist / 20));
  if (ahead <= FIT_AHEAD_RATIO * FIT_HISTORY) return { from, to: n - 1 + Math.max(margin, ahead), nextInView: true };
  return { from, to: n + margin, nextInView: false };
}

/** Local-time seconds for a list of UTC seconds, kept strictly increasing (a DST fold drops the repeated hour). */
export function localTimes(utc: readonly number[], prev = -Infinity): number[] {
  const out: number[] = [];
  let last = prev;
  for (const t of utc) {
    const l = localSec(t);
    if (l > last) {
      out.push(l);
      last = l;
    }
  }
  return out;
}
