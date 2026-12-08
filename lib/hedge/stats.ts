/**
 * Small, exact statistics for the Hedge page's risk panels: returns aligned
 * across markets by bar time, Pearson correlation, beta, the
 * minimum-variance hedge ratio, z-scores, quantiles and histogram bins.
 * Pure; no sampling, no smoothing, nothing estimated that is not named.
 */

/** A price series: bar open times (epoch ms, ascending) and closes. */
export interface PriceSeries {
  symbol: string;
  t: readonly number[];
  c: readonly number[];
}

/**
 * Log returns of every market over the bar times all of them share, so each
 * correlation is computed on the same hours. A missing bar in any series
 * drops that step for all (never interpolated).
 */
export function alignedReturns(series: readonly PriceSeries[]): { t: number[]; returns: Record<string, number[]> } {
  if (!series.length) return { t: [], returns: {} };
  const maps = series.map((s) => {
    const m = new Map<number, number>();
    for (let i = 0; i < s.t.length; i++) if (s.c[i]! > 0) m.set(s.t[i]!, s.c[i]!);
    return m;
  });
  const shared = [...maps[0]!.keys()].filter((t) => maps.every((m) => m.has(t))).sort((a, b) => a - b);
  const returns: Record<string, number[]> = Object.fromEntries(series.map((s) => [s.symbol, [] as number[]]));
  const t: number[] = [];
  for (let i = 1; i < shared.length; i++) {
    t.push(shared[i]!);
    series.forEach((s, k) => returns[s.symbol]!.push(Math.log(maps[k]!.get(shared[i]!)! / maps[k]!.get(shared[i - 1]!)!)));
  }
  return { t, returns };
}

export function mean(x: readonly number[]): number {
  if (!x.length) return NaN;
  let s = 0;
  for (const v of x) s += v;
  return s / x.length;
}

/** Sample standard deviation (n − 1). */
export function stdev(x: readonly number[]): number {
  if (x.length < 2) return NaN;
  const m = mean(x);
  let s = 0;
  for (const v of x) s += (v - m) ** 2;
  return Math.sqrt(s / (x.length - 1));
}

/** Sample covariance (n − 1). */
export function covariance(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 2) return NaN;
  const ma = mean(a.slice(0, n));
  const mb = mean(b.slice(0, n));
  let s = 0;
  for (let i = 0; i < n; i++) s += (a[i]! - ma) * (b[i]! - mb);
  return s / (n - 1);
}

/** Pearson correlation; NaN when either side does not vary. */
export function correlation(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length);
  const sa = stdev(a.slice(0, n));
  const sb = stdev(b.slice(0, n));
  if (!(sa > 0 && sb > 0)) return NaN;
  return Math.max(-1, Math.min(1, covariance(a, b) / (sa * sb)));
}

/** Beta of `y` on `x`: cov(y, x) / var(x). How much y moves per 1 of x. */
export function beta(y: readonly number[], x: readonly number[]): number {
  const v = covariance(x, x);
  return v > 0 ? covariance(y, x) / v : NaN;
}

/**
 * The minimum-variance hedge of a position in `base` with an opposite
 * position in `hedge`: notional ratio h* = cov(base, hedge) / var(hedge), and
 * the share of the base's variance it removes, ρ² (both over the same
 * returns). The hedge does not touch the part of a move ρ does not explain,
 * such as a release jump that hits one market alone.
 */
export function hedgeRatio(base: readonly number[], hedge: readonly number[]): { ratio: number; varianceCut: number } {
  const rho = correlation(base, hedge);
  return { ratio: beta(base, hedge), varianceCut: Number.isFinite(rho) ? rho * rho : NaN };
}

/**
 * How unusual the last `k` returns' sum is against every `k`-step sum in the
 * series (non-overlapping, most recent last): (last − mean) / stdev.
 */
export function zScoreOfLast(returns: readonly number[], k: number): number {
  const sums: number[] = [];
  for (let end = returns.length; end - k >= 0; end -= k) {
    let s = 0;
    for (let i = end - k; i < end; i++) s += returns[i]!;
    sums.unshift(s);
  }
  if (sums.length < 3) return NaN;
  const last = sums[sums.length - 1]!;
  const sd = stdev(sums);
  return sd > 0 ? (last - mean(sums)) / sd : NaN;
}

/** Linear-interpolated quantile of an ascending array (q in [0, 1]). */
export function quantile(sorted: readonly number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = Math.min(1, Math.max(0, q)) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export interface Bin {
  lo: number;
  hi: number;
  n: number;
}

/**
 * Counts per equal-width bin over [lo, hi): values below lo go in the first
 * bin and values at or above hi in the last, so every value is counted once.
 */
export function histogram(values: readonly number[], lo: number, hi: number, bins: number): Bin[] {
  const w = (hi - lo) / bins;
  const out: Bin[] = Array.from({ length: bins }, (_, i) => ({ lo: lo + i * w, hi: lo + (i + 1) * w, n: 0 }));
  if (!(w > 0)) return out;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    const i = Math.min(bins - 1, Math.max(0, Math.floor((v - lo) / w)));
    out[i]!.n++;
  }
  return out;
}
