import { describe, expect, it } from "vitest";
import { computeLiqOdds, scenarioMoves, scenarioTable, worstOdds } from "./engine";
import { isolatedDistance, liqDistance, liquidationPrice, maintenanceRateFor, tierFor } from "./distance";
import { monteCarloTouch } from "./montecarlo";
import { eventTouch, quietTouch, touchDown } from "./touch";
import { collateralToAdd, distanceForOdds, sizeToCut } from "./solve";
import { erfc, normCdf } from "./normal";
import { JOBS_TEST_EVENT, solLong20x } from "./fixtures";

const SOL_EVENT = { annualVol: 0.7, jump: [{ weight: 1, mean: 0, sd: 0.018 }] };
const WINDOW = { minutes: 90, releaseAt: 30 };

describe("normal helpers", () => {
  it("Φ matches known values, including the far tail", () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 7);
    expect(normCdf(1.959963985)).toBeCloseTo(0.975, 6);
    expect(normCdf(-3)).toBeCloseTo(0.0013498980316, 8);
    // Relative accuracy in the tail.
    expect(normCdf(-6) / 9.865876450377e-10).toBeCloseTo(1, 5);
    expect(erfc(0)).toBeCloseTo(1, 7);
  });
});

describe("liquidation distance", () => {
  it("brief acceptance: SOL long, C/N = 1/20, m = 2% -> 3.06%", () => {
    expect(isolatedDistance("long", 1 / 20, 0.02)).toBeCloseTo(0.030612, 5);
    expect(liqDistance({ side: "long", notional: 10_000, equity: 500, maintenanceRate: 0.02, otherMaintenanceMargin: 0 }))
      .toBeCloseTo(0.030612, 5);
  });

  it("10x long is 8.16%, shorts use (1 + C/N)/(1 + m) - 1", () => {
    expect(isolatedDistance("long", 0.1, 0.02)).toBeCloseTo(0.08163, 4);
    expect(isolatedDistance("short", 1 / 20, 0.02)).toBeCloseTo(1.05 / 1.02 - 1, 10);
    expect(liqDistance({ side: "short", notional: 10_000, equity: 500, maintenanceRate: 0.02, otherMaintenanceMargin: 0 }))
      .toBeCloseTo(1.05 / 1.02 - 1, 10);
  });

  it("matches Phoenix's own liquidation price on a live isolated SOL position", () => {
    // Wallet FZws…GPKH, slot 476993201: 1.97 SOL long @ 64.40, mark 64.80,
    // effective collateral 26.234583, maintenance 2.55312 (2% of 127.656).
    const mark = 127.656 / 1.97;
    const d = liqDistance({ side: "long", notional: 127.656, equity: 26.234583, maintenanceRate: 0.02, otherMaintenanceMargin: 0 });
    expect(liquidationPrice(mark, "long", d)).toBeCloseTo(52.53, 1);
  });

  it("cross margin: other positions' maintenance shrinks the buffer", () => {
    const iso = liqDistance({ side: "long", notional: 10_000, equity: 1_000, maintenanceRate: 0.02, otherMaintenanceMargin: 0 });
    const cross = liqDistance({ side: "long", notional: 10_000, equity: 1_000, maintenanceRate: 0.02, otherMaintenanceMargin: 300 });
    expect(cross).toBeLessThan(iso);
    expect(cross).toBeCloseTo((1_000 - 300 - 200) / (10_000 * 0.98), 10);
  });

  it("is 0 when already at maintenance and Infinity with no notional", () => {
    expect(liqDistance({ side: "long", notional: 10_000, equity: 150, maintenanceRate: 0.02, otherMaintenanceMargin: 0 })).toBe(0);
    expect(liqDistance({ side: "long", notional: 0, equity: 150, maintenanceRate: 0.02, otherMaintenanceMargin: 0 })).toBe(Infinity);
  });

  it("picks the tier by size and applies the maintenance factor", () => {
    const tiers = [
      { maxLeverage: 25, maxSizeBase: 1000, initialMarginRate: 0.04 },
      { maxLeverage: 10, maxSizeBase: 5000, initialMarginRate: 0.1 },
    ];
    expect(tierFor(tiers, 10)?.maxLeverage).toBe(25);
    expect(tierFor(tiers, 2000)?.maxLeverage).toBe(10);
    expect(tierFor(tiers, 1e9)?.maxLeverage).toBe(10);
    expect(maintenanceRateFor({ tiers, maintenanceFactor: 0.5 }, 10)).toBeCloseTo(0.02, 12);
  });
});

describe("touch probabilities", () => {
  const d = isolatedDistance("long", 1 / 20, 0.02);

  it("brief acceptance: ~9.4% with the release, ~0.06% quiet (within about a point)", () => {
    const withEvent = eventTouch(d, "long", SOL_EVENT, WINDOW);
    const quiet = quietTouch(d, "long", 0.7, 90);
    expect(Math.abs(withEvent - 0.094)).toBeLessThan(0.01);
    expect(Math.abs(quiet - 0.0006)).toBeLessThan(0.0005);
    // Tighter: the independent 400k-path reproduction gave 9.64% and 0.068%.
    expect(withEvent).toBeCloseTo(0.0964, 2);
    expect(quiet).toBeCloseTo(0.00068, 4);
  });

  it("reproduces the validation table (15x, 10x, full day)", () => {
    const d15 = isolatedDistance("long", 1 / 15, 0.02);
    const d10 = isolatedDistance("long", 1 / 10, 0.02);
    expect(eventTouch(d15, "long", SOL_EVENT, WINDOW)).toBeCloseTo(0.0138, 3);
    expect(eventTouch(d10, "long", SOL_EVENT, WINDOW)).toBeLessThan(0.0001);
    expect(quietTouch(d, "long", 0.7, 1440)).toBeCloseTo(0.402, 2);
    expect(eventTouch(d, "long", SOL_EVENT, { minutes: 1440, releaseAt: 840 })).toBeCloseTo(0.441, 2);
  });

  it("agrees with the seeded Monte Carlo (Brownian-bridge) within 3 standard errors", () => {
    for (const side of ["long", "short"] as const) {
      const exact = eventTouch(d, side, SOL_EVENT, WINDOW);
      const mc = monteCarloTouch(d, side, SOL_EVENT, WINDOW, { paths: 60_000, seed: 7 });
      expect(Math.abs(exact - mc.touch)).toBeLessThan(3 * mc.stderr + 1e-4);
    }
  });

  it("touch beats finish by 1.3-1.6x inside an event window", () => {
    const mc = monteCarloTouch(d, "long", SOL_EVENT, WINDOW, { paths: 60_000, seed: 11 });
    const ratio = mc.touch / mc.finish;
    expect(ratio).toBeGreaterThan(1.3);
    expect(ratio).toBeLessThan(1.7);
  });

  it("is monotone in distance and bounded", () => {
    let prev = 1;
    for (const dist of [0, 0.005, 0.01, 0.02, 0.03, 0.05, 0.1, 0.2]) {
      const p = eventTouch(dist, "long", SOL_EVENT, WINDOW);
      expect(p).toBeLessThanOrEqual(prev + 1e-12);
      expect(p).toBeGreaterThanOrEqual(0);
      prev = p;
    }
    expect(eventTouch(0, "long", SOL_EVENT, WINDOW)).toBe(1);
    expect(touchDown(0.01, 0, 0.01, 10)).toBe(1);
  });

  it("degenerates to the quiet window with no jump, and handles a jump at t=0", () => {
    const noJump = eventTouch(d, "long", { annualVol: 0.7, jump: [] }, WINDOW);
    expect(noJump).toBeCloseTo(quietTouch(d, "long", 0.7, 90), 12);
    const atStart = eventTouch(d, "long", SOL_EVENT, { minutes: 90, releaseAt: 0 });
    const mc = monteCarloTouch(d, "long", SOL_EVENT, { minutes: 90, releaseAt: 0 }, { paths: 40_000, seed: 3 });
    expect(Math.abs(atStart - mc.touch)).toBeLessThan(3 * mc.stderr + 1e-4);
  });

  it("stays accurate when the jump dwarfs diffusion (FX) and vice versa", () => {
    // Low-vol FX with a print 10x its 30-minute diffusion, and a meme coin
    // with a tiny jump: compare defaults to a 16x finer grid and to MC.
    const cases = [
      { annualVol: 0.08, sd: 0.008, d: 0.005 },
      { annualVol: 0.05, sd: 0.002, d: 0.002 },
      { annualVol: 1.5, sd: 0.0005, d: 0.01 },
    ];
    for (const c of cases) {
      const m = { annualVol: c.annualVol, jump: [{ weight: 1, mean: 0, sd: c.sd }] };
      const v = eventTouch(c.d, "long", m, WINDOW);
      const fine = eventTouch(c.d, "long", m, WINDOW, { intervals: 1536, jumpIntervals: 512 });
      expect(Math.abs(v - fine)).toBeLessThan(2e-5);
      const mc = monteCarloTouch(c.d, "long", m, WINDOW, { paths: 40_000, seed: 13 });
      expect(Math.abs(v - mc.touch)).toBeLessThan(3 * mc.stderr + 2e-3);
    }
  });

  it("a fat-tail mixture agrees with Monte Carlo", () => {
    const model = { annualVol: 0.7, jump: [{ weight: 0.85, mean: 0, sd: 0.018 }, { weight: 0.15, mean: 0, sd: 0.045 }] };
    const exact = eventTouch(d, "long", model, WINDOW);
    const mc = monteCarloTouch(d, "long", model, WINDOW, { paths: 60_000, seed: 5 });
    expect(Math.abs(exact - mc.touch)).toBeLessThan(3 * mc.stderr + 1e-4);
    expect(exact).toBeGreaterThan(eventTouch(d, "long", SOL_EVENT, WINDOW));
  });
});

describe("engine", () => {
  it("computes the brief's case end to end with inputs visible", () => {
    const odds = computeLiqOdds(solLong20x(), JOBS_TEST_EVENT);
    expect(odds.distance).toBeCloseTo(0.0306, 4);
    expect(odds.liquidationPrice).toBeCloseTo(96.94, 2);
    expect(Math.abs(odds.withEvent - 0.094)).toBeLessThan(0.01);
    expect(odds.quiet).toBeLessThan(0.0012);
    expect(odds.multiple).toBeGreaterThan(50);
    expect(odds.inputs).toMatchObject({ annualVol: 0.7, windowMinutes: 90, releaseOffsetMinutes: 30 });
    expect(odds.inputs.jumpSd).toBeCloseTo(0.018, 12);
    expect(odds.crossMarginLabel).toBeNull();
  });

  it("labels cross-margin positions", () => {
    const odds = computeLiqOdds(solLong20x({ marginMode: "cross", subaccountIndex: 0 }), JOBS_TEST_EVENT);
    expect(odds.crossMarginLabel).toMatch(/Cross margin/);
  });

  it("BTC uses 45% vol and a 1.2% jump", () => {
    const odds = computeLiqOdds(solLong20x({ symbol: "BTC" }), JOBS_TEST_EVENT);
    expect(odds.inputs.annualVol).toBe(0.45);
    expect(odds.inputs.jumpSd).toBeCloseTo(0.012, 10);
  });

  it("scenario table: a 3.06% drop liquidates the 20x long", () => {
    const rows = scenarioTable(solLong20x(), [-0.031, -0.03, 0.02]);
    expect(rows[0].liquidated).toBe(true);
    expect(rows[1].liquidated).toBe(false);
    expect(rows[2].pnl).toBeCloseTo(200, 6);
    expect(scenarioMoves(0.018)).toHaveLength(6);
  });

  it("worstOdds picks the highest event odds", () => {
    const a = computeLiqOdds(solLong20x(), JOBS_TEST_EVENT);
    const b = computeLiqOdds(solLong20x({ id: "b", collateral: 1000 }), JOBS_TEST_EVENT);
    expect(worstOdds([b, a])?.positionId).toBe(a.positionId);
    expect(worstOdds([])).toBeNull();
  });
});

describe("solver", () => {
  it("distanceForOdds inverts eventTouch", () => {
    const target = 0.01;
    const dist = distanceForOdds(target, "long", SOL_EVENT, WINDOW);
    expect(eventTouch(dist, "long", SOL_EVENT, WINDOW)).toBeCloseTo(target, 5);
  });

  it("collateral to add and size to cut both reach the target distance", () => {
    const p = solLong20x();
    const target = 0.06;
    const add = collateralToAdd(p, target);
    expect(liqDistance({ side: "long", notional: 10_000, equity: 500 + add, maintenanceRate: 0.02, otherMaintenanceMargin: 0 }))
      .toBeCloseTo(target, 9);
    const cut = sizeToCut(p, target, 0.00035);
    expect(cut.cutFraction).toBeGreaterThan(0);
    expect(liqDistance({ side: "long", notional: cut.keepNotional, equity: 500 - cut.fee, maintenanceRate: 0.02, otherMaintenanceMargin: 0 }))
      .toBeCloseTo(target, 9);
  });

  it("brief's timeout: cutting 20x to 5x costs $2.63 out (and the same back)", () => {
    const p = solLong20x();
    const cut = sizeToCut(p, isolatedDistance("long", 1 / 5, 0.02), 0.00035);
    expect(cut.keepNotional).toBeGreaterThan(2400);
    expect(cut.keepNotional).toBeLessThan(2500);
    expect(cut.fee + cut.restoreFee).toBeCloseTo(5.25, 1);
  });

  it("no cut when already safe", () => {
    expect(sizeToCut(solLong20x({ collateral: 5000 }), 0.05).cutFraction).toBe(0);
  });
});
