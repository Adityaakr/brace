/**
 * The Hedge page's cross-market read: how the base market has moved with
 * Brace's other main Phoenix perps over the last 30 days of hourly mark
 * closes. Correlation matrix, each market's beta to the base, the
 * minimum-variance hedge ratio and the variance it removes (ρ²), 30-day
 * realized vol, and how unusual the last 24 hours were (z-score).
 *
 * Pure: the series come in, plain numbers go out (serializable, so the
 * server can stream them to the calculator). Pairs are aligned on the hours
 * both markets share, so a market with gaps (gold's weekend) does not cut
 * the history of the others.
 */
import { alignedReturns, beta, correlation, hedgeRatio, stdev, zScoreOfLast, type PriceSeries } from "./stats";

const HOURS_PER_YEAR = 24 * 365;
/** Fewer shared hourly returns than this and a pair reads "not enough data". */
export const MIN_SHARED_HOURS = 24 * 7;

export interface IntelRow {
  symbol: string;
  /** Correlation with the base, hourly log returns. */
  rho: number | null;
  /** Beta of this market to the base: its move per 1% of the base's. */
  betaToBase: number | null;
  /** Minimum-variance hedge: notional of this market (opposite side) per $1 of the base. */
  hedgeRatio: number | null;
  /** Share of the base's hourly variance that hedge removes (ρ²). */
  varianceCut: number | null;
  /** Annualized realized vol of hourly log returns over the window. */
  vol: number | null;
  /** Last 24 hours' log return, and its z-score against every 24-hour block in the window. */
  ret24: number | null;
  z24: number | null;
  /** Shared hourly returns with the base. */
  hours: number;
}

export interface Intel {
  base: string;
  symbols: string[];
  /** Pairwise correlations (null: not enough shared hours). */
  matrix: (number | null)[][];
  rows: IntelRow[];
  /** First and last bar time used, epoch ms; bars per market. */
  from: number;
  to: number;
  hours: number;
  /** Markets Phoenix did not answer for. */
  missing: string[];
  source: string;
}

export const INTEL_SOURCE = "Phoenix mark price, 1-hour closes";

const fin = (x: number): number | null => (Number.isFinite(x) ? x : null);

export function buildIntel(base: string, series: readonly PriceSeries[], missing: string[] = []): Intel {
  const symbols = series.map((s) => s.symbol);
  const bySym = new Map(series.map((s) => [s.symbol, s]));
  const pair = (a: string, b: string) => alignedReturns([bySym.get(a)!, bySym.get(b)!]);
  const matrix: (number | null)[][] = symbols.map(() => symbols.map(() => null));
  for (let i = 0; i < symbols.length; i++) {
    matrix[i]![i] = 1;
    for (let j = i + 1; j < symbols.length; j++) {
      const { returns, t } = pair(symbols[i]!, symbols[j]!);
      const v = t.length >= MIN_SHARED_HOURS ? fin(correlation(returns[symbols[i]!]!, returns[symbols[j]!]!)) : null;
      matrix[i]![j] = v;
      matrix[j]![i] = v;
    }
  }
  const own = (s: PriceSeries) => alignedReturns([s]).returns[s.symbol]!;
  const rows: IntelRow[] = [];
  const b = bySym.get(base);
  for (const s of series) {
    const r = own(s);
    const vol = r.length >= MIN_SHARED_HOURS ? fin(stdev(r) * Math.sqrt(HOURS_PER_YEAR)) : null;
    const ret24 = r.length >= 24 ? r.slice(-24).reduce((x, y) => x + y, 0) : null;
    const z24 = r.length >= 24 * 3 ? fin(zScoreOfLast(r, 24)) : null;
    if (!b || s.symbol === base) {
      rows.push({ symbol: s.symbol, rho: s.symbol === base ? 1 : null, betaToBase: s.symbol === base ? 1 : null, hedgeRatio: s.symbol === base ? 1 : null, varianceCut: s.symbol === base ? 1 : null, vol, ret24, z24, hours: r.length });
      continue;
    }
    const { returns, t } = pair(base, s.symbol);
    const ok = t.length >= MIN_SHARED_HOURS;
    const rb = returns[base]!;
    const rs = returns[s.symbol]!;
    const h = ok ? hedgeRatio(rb, rs) : null;
    rows.push({
      symbol: s.symbol,
      rho: ok ? fin(correlation(rb, rs)) : null,
      betaToBase: ok ? fin(beta(rs, rb)) : null,
      hedgeRatio: h ? fin(h.ratio) : null,
      varianceCut: h ? fin(h.varianceCut) : null,
      vol,
      ret24,
      z24,
      hours: t.length,
    });
  }
  const times = series.flatMap((s) => (s.t.length ? [s.t[0]!, s.t[s.t.length - 1]!] : []));
  return {
    base,
    symbols,
    matrix,
    rows,
    from: times.length ? Math.min(...times) : 0,
    to: times.length ? Math.max(...times) : 0,
    hours: Math.max(0, ...series.map((s) => s.t.length)),
    missing,
    source: INTEL_SOURCE,
  };
}
