import { describe, expect, it } from "vitest";
import { JOBS_TEST_EVENT } from "@/lib/odds/fixtures";
import { isolatedDistance } from "@/lib/odds";
import { leverageForDistance, quoteWhatIf } from "./quote";
import { rateLimiter } from "./http";

const SOL = { tiers: [{ maxLeverage: 25, maxSizeBase: 321646.84, initialMarginRate: 0.04 }], maintenanceFactor: 0.5, assetClass: "crypto" as const };

describe("what-if quotes", () => {
  it("SOL 20x long through the jobs report: the brief's geometry, v2 odds", () => {
    const q = quoteWhatIf({ symbol: "SOL", side: "long", leverage: 20, price: 100 }, SOL, JOBS_TEST_EVENT);
    expect(q.maintenanceRate).toBeCloseTo(0.02, 12);
    expect(q.distance).toBeCloseTo(0.030612, 5);
    expect(q.liquidationPrice).toBeCloseTo(96.9388, 3);
    expect(q.withEvent).toBeCloseTo(0.0194, 3);
    expect(q.quiet).toBeCloseTo(0.0088, 3);
    expect(q.inputs).toMatchObject({ tailDf: 4, jumpSource: "floor", modelVersion: "2.0.0" });
    expect(q.shockScenario.withEvent).toBeGreaterThan(q.withEvent);
  });

  it("safe leverage keeps odds at the target and respects the market cap", () => {
    const q = quoteWhatIf({ symbol: "SOL", side: "long", leverage: 20 }, SOL, JOBS_TEST_EVENT);
    const [one, five] = q.safeLeverage;
    expect(one!.maxLeverage).toBeLessThan(five!.maxLeverage);
    expect(five!.maxLeverage).toBeLessThanOrEqual(25);
    expect(one!.maxLeverage).toBeGreaterThan(5);
    expect(one!.maxLeverage).toBeLessThan(20);
  });

  it("leverageForDistance inverts the isolated distance formula", () => {
    for (const side of ["long", "short"] as const) {
      const d = isolatedDistance(side, 1 / 12, 0.02);
      expect(leverageForDistance(d, side, 0.02)).toBeCloseTo(12, 9);
    }
  });
});

describe("rate limiter", () => {
  it("allows `limit` hits per window per key", () => {
    let t = 0;
    const allow = rateLimiter(2, 1000, () => t);
    expect([allow("a"), allow("a"), allow("a"), allow("b")]).toEqual([true, true, false, true]);
    t = 1000;
    expect(allow("a")).toBe(true);
  });
});
