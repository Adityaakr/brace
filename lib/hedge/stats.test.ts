import { describe, expect, it } from "vitest";
import { alignedReturns, beta, correlation, covariance, hedgeRatio, histogram, mean, quantile, stdev, zScoreOfLast } from "./stats";
import { buildIntel, MIN_SHARED_HOURS } from "./intel";

const H = 3_600_000;

describe("basic statistics", () => {
  it("mean, sample stdev and covariance match hand-worked values", () => {
    expect(mean([1, 2, 3, 4])).toBe(2.5);
    // Sample variance of 2,4,4,4,5,5,7,9 is 32/7.
    expect(stdev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(Math.sqrt(32 / 7), 12);
    expect(covariance([1, 2, 3], [2, 4, 6])).toBeCloseTo(2, 12);
    expect(Number.isNaN(stdev([1]))).toBe(true);
  });

  it("correlation is ±1 for exact linear relations and NaN for a flat series", () => {
    const x = [0.01, -0.02, 0.03, 0.005, -0.01];
    expect(correlation(x, x.map((v) => 3 * v + 0.001))).toBeCloseTo(1, 12);
    expect(correlation(x, x.map((v) => -2 * v))).toBeCloseTo(-1, 12);
    expect(Number.isNaN(correlation(x, [1, 1, 1, 1, 1]))).toBe(true);
  });

  it("beta is the slope and the hedge ratio removes ρ² of the variance", () => {
    const x = [0.01, -0.02, 0.03, 0.005, -0.01, 0.002];
    const noise = [0.001, -0.002, 0.0, 0.003, -0.001, 0.002];
    const y = x.map((v, i) => 1.5 * v + noise[i]!);
    expect(beta(y.map((v, i) => 1.5 * x[i]!), x)).toBeCloseTo(1.5, 12);
    const h = hedgeRatio(y, x);
    const rho = correlation(y, x);
    expect(h.varianceCut).toBeCloseTo(rho * rho, 12);
    // The residual of y − h·x has exactly (1 − ρ²) of y's variance.
    const resid = y.map((v, i) => v - h.ratio * x[i]!);
    expect(stdev(resid) ** 2).toBeCloseTo(stdev(y) ** 2 * (1 - rho * rho), 12);
  });

  it("quantile interpolates and histogram counts every value once", () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([1, 2, 3, 4], 0)).toBe(1);
    expect(quantile([1, 2, 3, 4], 1)).toBe(4);
    const bins = histogram([-1, 0, 0.5, 0.99, 1, 1.5, 5], 0, 2, 4);
    expect(bins.map((b) => b.n)).toEqual([2, 2, 1, 2]);
    expect(bins.reduce((s, b) => s + b.n, 0)).toBe(7);
    expect(bins[3]!.hi).toBe(2);
  });

  it("z-score of the last block is measured against every block in the window", () => {
    // Nine flat-ish blocks of 2 steps, then a big last block.
    const r = [0.01, -0.01, 0.01, -0.01, 0.02, -0.02, 0.01, -0.01, 0.0, 0.0, 0.01, -0.01, 0.02, -0.02, 0.0, 0.0, 0.05, 0.05];
    const sums = [0, 0, 0, 0, 0, 0, 0, 0, 0.1];
    const want = (0.1 - mean(sums)) / stdev(sums);
    expect(zScoreOfLast(r, 2)).toBeCloseTo(want, 12);
    expect(Number.isNaN(zScoreOfLast([0.01, 0.02], 2))).toBe(true);
  });
});

describe("aligned returns", () => {
  it("uses only the bar times every series shares and never interpolates", () => {
    const a = { symbol: "A", t: [0, H, 2 * H, 3 * H], c: [100, 110, 121, 133.1] };
    const b = { symbol: "B", t: [0, 2 * H, 3 * H], c: [10, 12, 6] };
    const { t, returns } = alignedReturns([a, b]);
    expect(t).toEqual([2 * H, 3 * H]);
    expect(returns.A![0]).toBeCloseTo(Math.log(121 / 100), 12);
    expect(returns.B![0]).toBeCloseTo(Math.log(12 / 10), 12);
    expect(returns.B![1]).toBeCloseTo(Math.log(6 / 12), 12);
  });
});

describe("buildIntel", () => {
  // Two weeks of hourly closes: B moves exactly twice A's log return; C is independent-ish.
  const n = MIN_SHARED_HOURS + 40;
  const t = Array.from({ length: n }, (_, i) => i * H);
  const ra = Array.from({ length: n }, (_, i) => 0.004 * Math.sin(i * 1.7) + 0.002 * Math.cos(i * 0.31));
  const rc = Array.from({ length: n }, (_, i) => 0.003 * Math.sin(i * 2.9 + 1));
  const path = (r: number[], p0: number) => r.reduce<number[]>((acc, x, i) => (i ? [...acc, acc[i - 1]! * Math.exp(x)] : [p0]), []);
  const A = { symbol: "SOL", t, c: path(ra, 100) };
  const B = { symbol: "BTC", t, c: path(ra.map((x) => 2 * x), 90_000) };
  const C = { symbol: "GOLD", t: t.filter((_, i) => i % 7 !== 0), c: path(rc, 2000).filter((_, i) => i % 7 !== 0) };

  it("fills a symmetric matrix with 1 on the diagonal", () => {
    const x = buildIntel("SOL", [A, B, C]);
    expect(x.symbols).toEqual(["SOL", "BTC", "GOLD"]);
    for (let i = 0; i < 3; i++) {
      expect(x.matrix[i]![i]).toBe(1);
      for (let j = 0; j < 3; j++) expect(x.matrix[i]![j]).toBe(x.matrix[j]![i]);
    }
    expect(x.matrix[0]![1]).toBeCloseTo(1, 10);
  });

  it("beta, hedge ratio and variance cut against the base are exact for a scaled copy", () => {
    const x = buildIntel("SOL", [A, B, C]);
    const btc = x.rows.find((r) => r.symbol === "BTC")!;
    expect(btc.rho).toBeCloseTo(1, 10);
    // BTC moves 2 per 1 of SOL; hedging $1 of SOL takes $0.5 of BTC and removes all its variance.
    expect(btc.betaToBase).toBeCloseTo(2, 10);
    expect(btc.hedgeRatio).toBeCloseTo(0.5, 10);
    expect(btc.varianceCut).toBeCloseTo(1, 10);
    const sol = x.rows.find((r) => r.symbol === "SOL")!;
    expect(sol.rho).toBe(1);
    expect(sol.vol).toBeCloseTo(stdev(ra.slice(1)) * Math.sqrt(24 * 365), 10);
    expect(sol.ret24).toBeCloseTo(ra.slice(-24).reduce((s, v) => s + v, 0), 10);
  });

  it("aligns a gappy market pairwise, so it does not cut the others' history", () => {
    const x = buildIntel("SOL", [A, B, C]);
    expect(x.rows.find((r) => r.symbol === "BTC")!.hours).toBe(n - 1);
    expect(x.rows.find((r) => r.symbol === "GOLD")!.hours).toBeLessThan(n - 1);
  });

  it("says 'not enough data' instead of a number below the minimum shared hours", () => {
    const short = { symbol: "XRP", t: t.slice(0, 50), c: A.c.slice(0, 50) };
    const x = buildIntel("SOL", [A, short], ["HYPE"]);
    expect(x.matrix[0]![1]).toBeNull();
    expect(x.rows.find((r) => r.symbol === "XRP")!.rho).toBeNull();
    expect(x.missing).toEqual(["HYPE"]);
  });
});
