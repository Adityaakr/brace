import { describe, expect, it } from "vitest";

import { scoreForecasts, weightedTally } from "./calibration";

describe("scoreForecasts", () => {
  it("handles no forecasts", () => {
    const s = scoreForecasts([]);
    expect(s.n).toBe(0);
    expect(s.brier).toBeNull();
    expect(s.buckets).toHaveLength(6);
  });

  it("scores a perfect forecaster at zero", () => {
    const s = scoreForecasts([
      { p: 1, hit: true },
      { p: 0, hit: false },
    ]);
    expect(s.brier).toBe(0);
    expect(s.logLoss).toBeLessThan(0.001);
  });

  it("computes Brier, base rate, skill and expected hits", () => {
    const f = [
      { p: 0.1, hit: false },
      { p: 0.1, hit: false },
      { p: 0.4, hit: true },
      { p: 0.02, hit: false },
    ];
    const s = scoreForecasts(f);
    expect(s.brier).toBeCloseTo((0.01 + 0.01 + 0.36 + 0.0004) / 4, 10);
    expect(s.baseRate).toBe(0.25);
    expect(s.expectedHits).toBeCloseTo(0.62, 10);
    expect(s.brierSkill).toBeCloseTo(1 - s.brier! / 0.1875, 10);
    expect(s.zScore).toBeGreaterThan(0);
    const bucket = s.buckets.find((b) => b.lo === 0.25);
    expect(bucket).toMatchObject({ n: 1, hits: 1, hitRate: 1 });
  });

  it("puts p = 1 in the top bucket and clamps junk", () => {
    const s = scoreForecasts([
      { p: 1, hit: true },
      { p: Number.NaN, hit: false },
      { p: 7, hit: true },
    ]);
    expect(s.buckets.at(-1)!.n).toBe(2);
    expect(s.buckets[0]!.n).toBe(1);
  });
});

describe("weightedTally", () => {
  it("weights by notional", () => {
    expect(
      weightedTally([
        { p: 0.5, hit: true, weight: 1000 },
        { p: 0.1, hit: false, weight: 500 },
      ]),
    ).toEqual({ expected: 550, realized: 1000, total: 1500 });
  });
});
