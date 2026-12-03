import { describe, expect, it } from "vitest";
import { liqGeometry, normCdf, touchOdds } from "./liq";

const SOL_JOBS = { annualVol: 0.7, jumpSd: 0.018, windowMinutes: 90, releaseOffsetMinutes: 30 };

describe("liqGeometry", () => {
  it("matches the brief's reference: SOL long, C/N = 1/20, m = 2% → 3.06%", () => {
    const g = liqGeometry({ side: "long", mark: 100, notional: 10_000, collateral: 500, maintenanceRate: 0.02 });
    expect(g.distance).toBeCloseTo(0.030612, 5);
    expect(g.liquidationPrice).toBeCloseTo(96.9388, 3);
    expect(g.leverage).toBe(20);
  });

  it("10x long → 8.16%", () => {
    const g = liqGeometry({ side: "long", mark: 100, notional: 10_000, collateral: 1_000, maintenanceRate: 0.02 });
    expect(g.distance).toBeCloseTo(0.081633, 5);
  });

  it("short uses (1 + C/N)/(1 + m) − 1", () => {
    const g = liqGeometry({ side: "short", mark: 100, notional: 10_000, collateral: 500, maintenanceRate: 0.02 });
    expect(g.distance).toBeCloseTo((1 + 0.05) / 1.02 - 1, 9);
    expect(g.liquidationPrice).toBeGreaterThan(100);
  });

  it("cross: account maintenance margin of other positions shrinks the distance", () => {
    const iso = liqGeometry({ side: "long", mark: 100, notional: 10_000, collateral: 1_000, maintenanceRate: 0.02 });
    const cross = liqGeometry({
      side: "long",
      mark: 100,
      notional: 10_000,
      collateral: 1_000,
      maintenanceRate: 0.02,
      maintenanceMargin: 200 + 300,
    });
    expect(cross.distance).toBeLessThan(iso.distance);
    expect(cross.distance).toBeCloseTo((1_000 - 500) / (10_000 * 0.98), 9);
  });

  it("already under maintenance → distance 0", () => {
    const g = liqGeometry({ side: "long", mark: 100, notional: 10_000, collateral: 150, maintenanceRate: 0.02 });
    expect(g.distance).toBe(0);
  });

  it("no position → infinite distance", () => {
    expect(liqGeometry({ side: "long", mark: 1, notional: 0, collateral: 1, maintenanceRate: 0.02 }).distance).toBe(
      Infinity,
    );
  });
});

describe("touchOdds", () => {
  it("brief reference: ~9.4% through the print, ~0.06% quiet (within a point)", () => {
    const o = touchOdds("long", 0.030612, SOL_JOBS);
    expect(Math.abs(o.withEvent - 0.094)).toBeLessThan(0.01);
    expect(Math.abs(o.quiet - 0.0006)).toBeLessThan(0.0005);
  });

  it("quiet window is the closed-form reflection 2Φ(−b/σ√T)", () => {
    const o = touchOdds("long", 0.05, { ...SOL_JOBS, jumpSd: 0 });
    const b = -Math.log(0.95);
    const sd = 0.7 * Math.sqrt(90 / (365 * 24 * 60));
    expect(o.quiet).toBeCloseTo(2 * normCdf(-b / sd), 12);
    expect(o.withEvent).toBe(o.quiet);
  });

  it("is monotone: further from liquidation → lower odds", () => {
    let prev = 1;
    for (const d of [0.01, 0.02, 0.03, 0.05, 0.08, 0.12]) {
      const o = touchOdds("long", d, SOL_JOBS);
      expect(o.withEvent).toBeLessThan(prev);
      expect(o.withEvent).toBeGreaterThanOrEqual(o.quiet);
      prev = o.withEvent;
    }
  });

  it("touch exceeds finish: with-event odds sit 1.2–2x the probability of finishing past the level", () => {
    const d = 0.030612;
    const b = -Math.log(1 - d);
    const T = 90 / (365 * 24 * 60);
    const finish = normCdf(-b / Math.sqrt(0.7 * 0.7 * T + 0.018 * 0.018));
    const o = touchOdds("long", d, SOL_JOBS);
    expect(o.withEvent / finish).toBeGreaterThan(1.2);
    expect(o.withEvent / finish).toBeLessThan(2);
  });

  it("degenerate inputs", () => {
    expect(touchOdds("long", 0, SOL_JOBS)).toEqual({ withEvent: 1, quiet: 1 });
    expect(touchOdds("short", Infinity, SOL_JOBS)).toEqual({ withEvent: 0, quiet: 0 });
    const atStart = touchOdds("long", 0.03, { ...SOL_JOBS, releaseOffsetMinutes: 0 });
    expect(atStart.withEvent).toBeGreaterThan(atStart.quiet);
  });

  it("a short's barrier sits closer in log space, so its odds are a little higher", () => {
    const l = touchOdds("long", 0.04, SOL_JOBS).withEvent;
    const s = touchOdds("short", 0.04, SOL_JOBS).withEvent;
    expect(s).toBeGreaterThan(l);
    expect((s - l) / l).toBeLessThan(0.3);
  });
});
