import { describe, expect, it } from "vitest";
import { computeLiqOdds, scenarioMoves, scenarioTable, worstOdds } from "./engine";
import { isolatedDistance, liqDistance, liquidationPrice, maintenanceRateFor, tierFor } from "./distance";
import { monteCarloTouch } from "./montecarlo";
import { eventTouch, quietTouch, touchDown } from "./touch";
import { holdThroughTouch } from "./hold";
import { mixVariance, varianceNodes } from "./tails";
import { holdLegs, holdThrough } from "./engine";
import { collateralToAdd, distanceForOdds, sizeToCut } from "./solve";
import { erfc, normCdf } from "./normal";
import { JOBS_TEST_EVENT, solLong20x } from "./fixtures";

/** The brief's v1 path: Gaussian diffusion at 70% vol, 1.8% Gaussian jump. The integrator oracles pin to it. */
const SOL_EVENT = { annualVol: 0.7, jump: [{ weight: 1, mean: 0, sd: 0.018 }], tailDf: 0 };
/** The same path with the v2 Student-t(4) diffusion. */
const SOL_EVENT_T = { ...SOL_EVENT, tailDf: 4 };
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
    const quiet = quietTouch(d, "long", 0.7, 90, 0);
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
    expect(quietTouch(d, "long", 0.7, 1440, 0)).toBeCloseTo(0.402, 2);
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
    const noJump = eventTouch(d, "long", { annualVol: 0.7, jump: [], tailDf: 0 }, WINDOW);
    expect(noJump).toBeCloseTo(quietTouch(d, "long", 0.7, 90, 0), 12);
    const noJumpT = eventTouch(d, "long", { annualVol: 0.7, jump: [] }, WINDOW);
    expect(noJumpT).toBeCloseTo(quietTouch(d, "long", 0.7, 90), 4);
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
      const m = { annualVol: c.annualVol, jump: [{ weight: 1, mean: 0, sd: c.sd }], tailDf: 0 };
      const v = eventTouch(c.d, "long", m, WINDOW);
      const fine = eventTouch(c.d, "long", m, WINDOW, { intervals: 1536, jumpIntervals: 512 });
      expect(Math.abs(v - fine)).toBeLessThan(2e-5);
      const mc = monteCarloTouch(c.d, "long", m, WINDOW, { paths: 40_000, seed: 13 });
      expect(Math.abs(v - mc.touch)).toBeLessThan(3 * mc.stderr + 2e-3);
    }
  });

  it("a fat-tail mixture agrees with Monte Carlo", () => {
    const model = { annualVol: 0.7, jump: [{ weight: 0.85, mean: 0, sd: 0.018 }, { weight: 0.15, mean: 0, sd: 0.045 }], tailDf: 0 };
    const exact = eventTouch(d, "long", model, WINDOW);
    const mc = monteCarloTouch(d, "long", model, WINDOW, { paths: 60_000, seed: 5 });
    expect(Math.abs(exact - mc.touch)).toBeLessThan(3 * mc.stderr + 1e-4);
    expect(exact).toBeGreaterThan(eventTouch(d, "long", SOL_EVENT, WINDOW));
  });
});

describe("Student-t window (v2 fat tails)", () => {
  const d = isolatedDistance("long", 1 / 20, 0.02);

  it("keeps the variance: E[V] = 1 under the quadrature", () => {
    for (const n of [16, 32, 128]) {
      const { v, w } = varianceNodes(4, n);
      let ev = 0;
      let sw = 0;
      for (let i = 0; i < v.length; i++) {
        ev += w[i]! * v[i]!;
        sw += w[i]!;
      }
      expect(sw).toBeCloseTo(1, 12);
      expect(ev).toBeCloseTo(1, 2);
    }
    expect(mixVariance(4, () => 1)).toBeCloseTo(1, 12);
  });

  it("quiet SOL 20x: about 0.9% against the Gaussian 0.07%, in line with 3/280 quiet touches in the backtest", () => {
    const t = quietTouch(d, "long", 0.7, 90);
    const g = quietTouch(d, "long", 0.7, 90, 0);
    expect(g).toBeCloseTo(0.0007, 4);
    expect(t).toBeGreaterThan(0.006);
    expect(t).toBeLessThan(0.012);
  });

  it("14 nodes stay within ~1% of a converged 512-node mixture from 20% down to 2e-5", () => {
    for (const dist of [0.01, 0.0306, 0.0813, 0.15]) {
      const f = (n: number) => mixVariance(4, (v) => quietTouch(dist, "long", 0.7 * Math.sqrt(v), 90, 0), n);
      expect(Math.abs(f(14) / f(512) - 1)).toBeLessThan(0.012);
    }
  });

  it("14 nodes agree with a 128-node reference and with Monte Carlo", () => {
    const fat = eventTouch(d, "long", SOL_EVENT_T, WINDOW);
    const ref = eventTouch(d, "long", SOL_EVENT_T, WINDOW, { tailNodes: 128, intervals: 96, jumpIntervals: 32 });
    expect(Math.abs(fat / ref - 1)).toBeLessThan(0.01);
    const mc = monteCarloTouch(d, "long", SOL_EVENT_T, WINDOW, { paths: 60_000, seed: 21 });
    expect(Math.abs(fat - mc.touch)).toBeLessThan(3 * mc.stderr + 2e-3);
    const q = quietTouch(d, "short", 0.9, 90);
    const qmc = monteCarloTouch(d, "short", { annualVol: 0.9, jump: [] }, WINDOW, { paths: 60_000, seed: 22 });
    expect(Math.abs(q - qmc.touch)).toBeLessThan(3 * qmc.stderr + 5e-4);
  });

  it("the release window never prices below the quiet window", () => {
    for (const lev of [3, 5, 10, 20, 50]) {
      const dist = isolatedDistance("long", 1 / lev, 0.01);
      expect(eventTouch(dist, "long", SOL_EVENT_T, WINDOW)).toBeGreaterThanOrEqual(quietTouch(dist, "long", 0.7, 90) - 1e-6);
    }
  });
});

describe("hold-through (seeded Monte Carlo, exact bridge)", () => {
  const d10 = isolatedDistance("long", 1 / 10, 0.02);
  const d20 = isolatedDistance("long", 1 / 20, 0.02);
  const DAYS = 4.3 * 1440;

  it("reproduces the judge's random-walk figures: ~26% at 10x and ~68% at 20x over 4.3 days at 70% vol", () => {
    const g10 = holdThroughTouch(d10, "long", 0.7, [{ minutes: DAYS }], { tailDf: 0 });
    const g20 = holdThroughTouch(d20, "long", 0.7, [{ minutes: DAYS }], { tailDf: 0 });
    // Closed form for the same Brownian motion with drift (touchDown) is exact.
    const B10 = Math.log(1 - d10);
    const s = 0.7 / Math.sqrt(365 * 1440);
    expect(Math.abs(g10.touch - touchDown(B10, -0.5 * s * s, s, DAYS))).toBeLessThan(3 * g10.stderr);
    expect(g10.touch).toBeGreaterThan(0.24);
    expect(g10.touch).toBeLessThan(0.29);
    expect(g20.touch).toBeGreaterThan(0.64);
    expect(g20.touch).toBeLessThan(0.72);
  });

  it("matches the semi-analytic event window when the hold is exactly that window", () => {
    for (const model of [SOL_EVENT, SOL_EVENT_T]) {
      const h = holdThroughTouch(d20, "long", 0.7, [{ minutes: 30, jump: model.jump }, { minutes: 60 }], { tailDf: model.tailDf });
      const exact = eventTouch(d20, "long", model, WINDOW);
      expect(Math.abs(h.touch - exact)).toBeLessThan(3 * h.stderr + 1e-3);
    }
  });

  it("is deterministic, monotone in distance and bounded", () => {
    const legs = [{ minutes: 3000, jump: [{ weight: 1, mean: 0, sd: 0.012 }] }, { minutes: 60 }];
    const a = holdThroughTouch(0.05, "short", 0.8, legs);
    const b = holdThroughTouch(0.05, "short", 0.8, legs);
    expect(a.touch).toBe(b.touch);
    let prev = 1;
    for (const dist of [0, 0.01, 0.03, 0.06, 0.1, 0.2, 0.5]) {
      const p = holdThroughTouch(dist, "short", 0.8, legs).touch;
      expect(p).toBeLessThanOrEqual(prev);
      prev = p;
    }
    expect(holdThroughTouch(0, "long", 0.8, legs).touch).toBe(1);
    expect(holdThroughTouch(1, "long", 0.8, legs).touch).toBe(0);
  });

  it("holds through every release on the way, from now to the end of the target's window", () => {
    const now = Date.UTC(2026, 11, 5, 12);
    const cpi = { id: "cpi", kind: "cpi" as const, releaseAt: now + 2 * 86_400_000 };
    const fed = { id: "fed", kind: "fomc" as const, releaseAt: now + 4 * 86_400_000 };
    const h = holdLegs("SOL", "crypto", fed, [cpi, fed], now);
    expect(h.releases).toEqual(["cpi", "fed"]);
    expect(h.legs).toHaveLength(3);
    expect(h.to).toBe(fed.releaseAt + 60 * 60_000);
    expect(h.legs.reduce((a, l) => a + l.minutes, 0)).toBeCloseTo((h.to - now) / 60_000, 9);
    const through = holdThrough(solLong20x(), fed, [cpi, fed], now);
    const onlyFed = holdThrough(solLong20x(), fed, [fed], now);
    expect(through.touch).toBeGreaterThanOrEqual(onlyFed.touch);
    expect(through.paths).toBe(20_000);
    // Inside the window after the print: just the rest of the window, no jump.
    const late = holdLegs("SOL", "crypto", fed, [fed], fed.releaseAt + 10 * 60_000);
    expect(late.releases).toEqual([]);
    expect(late.legs).toEqual([{ minutes: 50 }]);
    expect(holdLegs("SOL", "crypto", fed, [fed], fed.releaseAt + 2 * 3_600_000).legs).toEqual([]);
  });
});

describe("engine", () => {
  it("computes the brief's case end to end with inputs visible (v1 path pinned)", () => {
    const odds = computeLiqOdds(solLong20x(), JOBS_TEST_EVENT, { tailDf: 0, jumpSd: 0.018 });
    expect(odds.distance).toBeCloseTo(0.0306, 4);
    expect(odds.liquidationPrice).toBeCloseTo(96.94, 2);
    expect(Math.abs(odds.withEvent - 0.094)).toBeLessThan(0.01);
    expect(odds.quiet).toBeLessThan(0.0012);
    expect(odds.multiple).toBeGreaterThan(50);
    expect(odds.inputs).toMatchObject({ annualVol: 0.7, windowMinutes: 90, releaseOffsetMinutes: 30, tailDf: 0, modelVersion: "2.1.0" });
    expect(odds.inputs.jumpSd).toBeCloseTo(0.018, 12);
    expect(odds.crossMarginLabel).toBeNull();
  });

  it("v2 defaults: Student-t(4) diffusion and the fitted SOL jobs jump, floored at half the brief's", () => {
    const odds = computeLiqOdds(solLong20x(), JOBS_TEST_EVENT);
    expect(odds.inputs).toMatchObject({ tailDf: 4, jumpSource: "floor", volSource: "config", modelVersion: "2.1.0" });
    expect(odds.inputs.jumpSd).toBeCloseTo(0.009, 12);
    expect(odds.withEvent).toBeGreaterThan(odds.quiet);
    expect(odds.quiet).toBeGreaterThan(0.006);
    // The backtest counted 8x more release-window touches than quiet ones at this level.
    expect(odds.multiple).toBeGreaterThan(1.5);
    expect(odds.multiple).toBeLessThan(20);
  });

  it("labels cross-margin positions", () => {
    const odds = computeLiqOdds(solLong20x({ marginMode: "cross", subaccountIndex: 0 }), JOBS_TEST_EVENT);
    expect(odds.crossMarginLabel).toMatch(/Cross margin/);
  });

  it("BTC uses 45% vol and its fitted 0.76% jobs jump × 1.3 for touches (above the 0.6% floor)", () => {
    const odds = computeLiqOdds(solLong20x({ symbol: "BTC" }), JOBS_TEST_EVENT);
    expect(odds.inputs.annualVol).toBe(0.45);
    expect(odds.inputs.jumpSd).toBeCloseTo(0.0076 * 1.3, 10);
    expect(odds.inputs.jumpSource).toBe("fitted");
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
