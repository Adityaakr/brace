/**
 * Calibration scoring for quoted liq odds. Pure functions, no I/O.
 *
 * A forecast is a probability p that a liquidation level is touched inside
 * the event window; the outcome is whether it was. We report:
 * - Brier score (mean squared error; 0 is perfect, lower is better),
 * - log loss (clamped so a 0% quote that was touched is finite),
 * - Brier skill vs always quoting the observed base rate,
 * - expected vs realized touches with a Poisson-binomial z-score,
 * - reliability buckets for a calibration chart.
 */

export interface Forecast {
  p: number;
  hit: boolean;
  /** Optional weight, e.g. notional in USD, for OI-weighted views. */
  weight?: number;
}

export interface ReliabilityBucket {
  lo: number;
  hi: number;
  n: number;
  meanP: number;
  hitRate: number;
  hits: number;
}

export interface CalibrationStats {
  n: number;
  hits: number;
  brier: number | null;
  logLoss: number | null;
  baseRate: number | null;
  meanForecast: number | null;
  /** 1 - brier / brier(base rate); > 0 beats quoting the base rate. */
  brierSkill: number | null;
  expectedHits: number;
  /** (hits - expected) / sd under the quoted probabilities. */
  zScore: number | null;
  buckets: ReliabilityBucket[];
}

/** Bucket edges tuned to where liq odds live: most mass is under 10%. */
export const BUCKET_EDGES = [0, 0.01, 0.05, 0.1, 0.25, 0.5, 1] as const;

const EPS = 1e-4;

export function clampP(p: number): number {
  if (!Number.isFinite(p)) return 0;
  return Math.min(1, Math.max(0, p));
}

export function scoreForecasts(forecasts: readonly Forecast[], edges: readonly number[] = BUCKET_EDGES): CalibrationStats {
  const n = forecasts.length;
  const buckets: ReliabilityBucket[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    buckets.push({ lo: edges[i] as number, hi: edges[i + 1] as number, n: 0, meanP: 0, hitRate: 0, hits: 0 });
  }
  if (n === 0) {
    return {
      n: 0,
      hits: 0,
      brier: null,
      logLoss: null,
      baseRate: null,
      meanForecast: null,
      brierSkill: null,
      expectedHits: 0,
      zScore: null,
      buckets,
    };
  }
  let sq = 0;
  let ll = 0;
  let hits = 0;
  let sumP = 0;
  let variance = 0;
  for (const f of forecasts) {
    const p = clampP(f.p);
    const y = f.hit ? 1 : 0;
    sq += (p - y) ** 2;
    const pc = Math.min(1 - EPS, Math.max(EPS, p));
    ll += -(y * Math.log(pc) + (1 - y) * Math.log(1 - pc));
    hits += y;
    sumP += p;
    variance += p * (1 - p);
    const b = buckets.find((bk, i) => p >= bk.lo && (p < bk.hi || (i === buckets.length - 1 && p <= bk.hi)));
    if (b) {
      b.n++;
      b.meanP += p;
      b.hits += y;
    }
  }
  for (const b of buckets) {
    if (b.n > 0) {
      b.meanP /= b.n;
      b.hitRate = b.hits / b.n;
    }
  }
  const brier = sq / n;
  const baseRate = hits / n;
  const brierRef = baseRate * (1 - baseRate);
  return {
    n,
    hits,
    brier,
    logLoss: ll / n,
    baseRate,
    meanForecast: sumP / n,
    brierSkill: brierRef > 0 ? 1 - brier / brierRef : null,
    expectedHits: sumP,
    zScore: variance > 0 ? (hits - sumP) / Math.sqrt(variance) : null,
    buckets,
  };
}

/** Sum of weights (e.g. USD notional) that was hit vs expected to be hit. */
export function weightedTally(forecasts: readonly Forecast[]): { expected: number; realized: number; total: number } {
  let expected = 0;
  let realized = 0;
  let total = 0;
  for (const f of forecasts) {
    const w = f.weight ?? 1;
    total += w;
    expected += clampP(f.p) * w;
    if (f.hit) realized += w;
  }
  return { expected, realized, total };
}
