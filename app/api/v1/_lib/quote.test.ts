import { describe, expect, it } from "vitest";
import { JOBS_TEST_EVENT } from "@/lib/odds/fixtures";
import { isolatedDistance } from "@/lib/odds";
import { leverageForDistance, quoteWhatIf, type QuoteContext } from "./quote";
import { quietTouch } from "@/lib/odds/touch";
import type { Ladder } from "@/lib/crowd/implied";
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
    expect(q.inputs).toMatchObject({ tailDf: 4, jumpSource: "floor", modelVersion: "2.1.0" });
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

describe("v2 answer: hold-through, window, quiet, crowd", () => {
  const FED = { ...JOBS_TEST_EVENT, id: "fed-2026-12-09", kind: "fomc" as const, releaseAt: Date.UTC(2026, 11, 9, 19) };
  const NOW = FED.releaseAt - 4.3 * 86_400_000;
  const vol = { annualVol: 0.7, volSource: "realized" as const, vol: { method: "ewma" as const, halfLifeDays: 3, lookbackDays: 30, samples: 12_000, bars: "1m+15m", asOf: NOW } };
  const ladder = (v: number): Ladder => {
    const minutes = (4 * 86_400_000) / 60_000;
    const strikes = [80, 85, 90, 95, 105, 110, 115].map((k) => {
      const direction = k < 100 ? ("down" as const) : ("up" as const);
      const d = direction === "down" ? 1 - k / 100 : k / 100 - 1;
      return { strike: k, direction, prob: quietTouch(d, direction === "down" ? "long" : "short", v, minutes) };
    });
    return { source: "polymarket", title: "SOL this week", url: "https://polymarket.com", volumeUsd: 2e5, closesAt: NOW + 4 * 86_400_000, asOf: NOW, strikes };
  };
  const ctx = (over: Partial<QuoteContext> = {}): QuoteContext => ({ now: NOW, releases: [FED], vol, ladders: [ladder(0.7)], spot: 100, ...over });

  it("leads with the whole hold: a 10x SOL long held 4.3 days through the Fed is far from Low", () => {
    const q = quoteWhatIf({ symbol: "SOL", side: "long", leverage: 10, price: 100 }, SOL, FED, ctx());
    expect(q.holdThrough).toBeGreaterThan(0.15);
    expect(q.holdThrough).toBeGreaterThan(q.window!);
    expect(q.window).toBe(q.withEvent);
    expect(q.risk!.basis).toBe("holdThrough");
    expect(q.risk!.label).not.toBe("Low");
    expect(q.hold!.releases).toEqual(["fed-2026-12-09"]);
    expect(q.hold!.paths).toBe(20_000);
    expect(q.inputs).toMatchObject({ volSource: "realized", annualVol: 0.7, modelVersion: "2.1.0" });
    expect(q.modelVersion).toBe("2.1.0");
  });

  it("puts the crowd beside the model, and flags a 2x gap", () => {
    const agree = quoteWhatIf({ symbol: "SOL", side: "long", leverage: 10, price: 100 }, SOL, FED, ctx());
    expect(agree.crowd?.venue).toBe("polymarket");
    expect(agree.disagreement).toBe(false);
    const fearful = quoteWhatIf({ symbol: "SOL", side: "long", leverage: 10, price: 100 }, SOL, FED, ctx({ ladders: [ladder(2.5)] }));
    expect(fearful.crowd!.probability).toBeGreaterThan(2 * fearful.holdThrough!);
    expect(fearful.disagreement).toBe(true);
    const none = quoteWhatIf({ symbol: "SOL", side: "long", leverage: 10, price: 100 }, SOL, FED, ctx({ ladders: [] }));
    expect(none.crowd).toBeNull();
    expect(none.crowdNote).toMatch(/No crowd/);
    expect(none.disagreement).toBeNull();
  });

  it("sizes by risk: the leverage for 1/5/10% through the hold, highest last", () => {
    const q = quoteWhatIf({ symbol: "SOL", side: "long", leverage: 10, price: 100 }, SOL, FED, ctx());
    const levs = q.holdSafeLeverage!.map((x) => x.maxLeverage);
    expect(levs[0]).toBeLessThan(levs[1]!);
    expect(levs[1]).toBeLessThanOrEqual(levs[2]!);
    expect(levs[2]).toBeLessThanOrEqual(25);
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
