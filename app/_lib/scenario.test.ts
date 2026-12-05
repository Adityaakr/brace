import { describe, expect, it } from "vitest";
import { liqDistance, marginAfterMove, scenarioRows } from "./scenario";
import { fixtureView } from "./__fixtures__/book";
import { MACRO_EVENTS, toSlateEvent } from "./events";

const DEMO_WALLET = fixtureView().wallet;
const EVENTS = MACRO_EVENTS.filter((d) => d.id === "jobs-2026-12-04").map((d) => toSlateEvent(d));

const solLong = { side: "long" as const, notional: 10_000, collateral: 500, maintenanceRate: 0.02 };

describe("liqDistance", () => {
  it("matches the spec's SOL 20x long acceptance figure (3.06%)", () => {
    expect(liqDistance(solLong)).toBeCloseTo(0.030612, 5);
  });
  it("matches the brief's 10x figure (8.16%)", () => {
    expect(liqDistance({ ...solLong, collateral: 1000 })).toBeCloseTo(0.081633, 5);
  });
  it("uses the short formula (1 + C/N)/(1 + m) − 1", () => {
    expect(liqDistance({ ...solLong, side: "short" })).toBeCloseTo(1.05 / 1.02 - 1, 10);
  });
  it("agrees with the engine's distances for the demo book", () => {
    for (const p of DEMO_WALLET.positions) expect(liqDistance(p)).toBeCloseTo(p.liqDistance, 4);
  });
});

describe("marginAfterMove", () => {
  it("leaves the full buffer at zero move", () => {
    const r = marginAfterMove(solLong, 0);
    expect(r.pnl).toBe(0);
    expect(r.marginLeft).toBeCloseTo(300, 8);
    expect(r.marginLeftPct).toBeCloseTo(1, 8);
    expect(r.liquidated).toBe(false);
  });
  it("liquidates exactly at the liquidation distance", () => {
    const d = liqDistance(solLong);
    expect(marginAfterMove(solLong, -d + 1e-6).liquidated).toBe(false);
    expect(marginAfterMove(solLong, -d - 1e-6).liquidated).toBe(true);
  });
  it("is symmetric in direction for shorts", () => {
    const short = { ...solLong, side: "short" as const };
    expect(marginAfterMove(short, 0.01).pnl).toBeCloseTo(-100, 8);
    expect(marginAfterMove(short, -0.01).pnl).toBeCloseTo(100, 8);
  });
});

describe("scenarioRows", () => {
  it("sorts worst outcome first for longs and shorts", () => {
    const [long, , short] = DEMO_WALLET.positions;
    const event = EVENTS.find((e) => e.outcomes.length > 0)!;
    const lr = scenarioRows(long!, event.outcomes);
    expect(lr[0]!.move).toBeLessThan(lr[lr.length - 1]!.move);
    const sr = scenarioRows(short!, event.outcomes);
    expect(sr[0]!.move).toBeGreaterThan(sr[sr.length - 1]!.move);
  });
});

describe("demo book through the real engine", () => {
  const { wallet, exposures } = fixtureView();
  const jobs = exposures.find((x) => x.event.kind === "jobs")!;
  const sol = jobs.odds.find((o) => o.market === "SOL")!;
  it("SOL 20x long sits 3.06% from liquidation", () => {
    expect(wallet.positions.find((p) => p.market === "SOL")!.liqDistance).toBeCloseTo(0.0306, 4);
  });
  it("jobs-window liq odds follow the v2 model: ~1.9% with the print vs ~0.9% quiet (fat tails, fitted jump)", () => {
    expect(sol.withEvent).toBeGreaterThan(0.015);
    expect(sol.withEvent).toBeLessThan(0.025);
    expect(sol.quiet).toBeGreaterThan(0.006);
    expect(sol.quiet).toBeLessThan(0.012);
    expect(sol.withEvent).toBeGreaterThan(sol.quiet);
  });
  it("the slate row carries the worst position's odds", () => {
    for (const x of exposures) expect(x.maxOdds).toBe(Math.max(...x.odds.map((o) => o.withEvent)));
  });
});
