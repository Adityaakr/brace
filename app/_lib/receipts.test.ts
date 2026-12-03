import { describe, expect, it } from "vitest";
import type { BoardAggregate, CalibrationTally } from "@/lib/receipts/model";
import { boardFromAggregate, calibrationFromTally } from "./receipts";
import { MACRO_EVENTS, toSlateEvent } from "./events";

const agg: BoardAggregate = {
  traders: 3,
  positions: 6,
  oiUsd: 1000,
  atRiskUsd: 300,
  atRiskPositions: 2,
  atRiskTraders: 1,
  threshold: 0.25,
  expectedLiqUsd: 120,
  expectedLiqUsdQuiet: 1,
  expectedLiquidations: 0.9,
  expectedLiquidationsQuiet: 0.01,
  bands: [
    { lo: 0, hi: 0.01, oiUsd: 100, positions: 1 },
    { lo: 0.01, hi: 0.05, oiUsd: 200, positions: 1 },
    { lo: 0.05, hi: 0.1, oiUsd: 150, positions: 1 },
    { lo: 0.1, hi: 0.25, oiUsd: 250, positions: 1 },
    { lo: 0.25, hi: 0.5, oiUsd: 200, positions: 1 },
    { lo: 0.5, hi: 1, oiUsd: 100, positions: 1 },
  ],
  bySymbol: [],
  top: [],
};

describe("boardFromAggregate", () => {
  it("folds the store's six buckets into the UI's four bands without losing notional", () => {
    const b = boardFromAggregate(agg, Date.UTC(2026, 11, 4, 12));
    expect(b.bands.map((x) => [x.band, x.notional, x.positions])).toEqual([
      ["calm", 100, 1],
      ["watch", 200, 1],
      ["danger", 400, 2],
      ["critical", 300, 2],
    ]);
    expect(b.bands.reduce((a, x) => a + x.notional, 0)).toBe(agg.oiUsd);
    expect(b.notionalAbove25).toBe(300);
    expect(b.takenAt).toBe("2026-12-04T12:00:00.000Z");
  });
});

describe("calibrationFromTally", () => {
  it("lists settled events with scores and keeps upcoming ones from the slate", () => {
    const slate = MACRO_EVENTS.map((d) => toSlateEvent(d));
    const stats = { n: 10, hits: 1, brier: 0.08, logLoss: null, baseRate: 0.1, meanForecast: 0.09, brierSkill: 0.1, expectedHits: 0.9, zScore: 0.1, buckets: [{ lo: 0.05, hi: 0.1, n: 10, meanP: 0.09, hitRate: 0.1, hits: 1 }] };
    const tally: CalibrationTally = {
      v: 1,
      updatedAt: Date.UTC(2026, 11, 4, 15),
      events: [{ eventId: "jobs-2026-12-04", title: "US jobs report", releaseAt: Date.UTC(2026, 11, 4, 13, 30), positions: 10, touched: 1, expectedTouches: 0.9, brier: 0.08 }],
      overall: stats,
      informative: stats,
      usd: { expected: 0, realized: 0, total: 0 },
    };
    const c = calibrationFromTally(tally, slate, Date.UTC(2026, 11, 4, 15));
    expect(c.totalPositions).toBe(10);
    expect(c.buckets[0]).toMatchObject({ meanQuoted: 0.09, touchedShare: 0.1, n: 10 });
    const jobs = c.events.find((e) => e.slug === "jobs-2026-12-04")!;
    expect(jobs.state).toBe("settled");
    expect(c.events.some((e) => e.slug === "fed-2026-12-09" && e.state === "upcoming")).toBe(true);
    expect(c.events.filter((e) => e.slug === "jobs-2026-12-04")).toHaveLength(1);
  });

  it("labels a past event with no receipt 'untracked', never 'upcoming' (Nov 10 CPI on Dec 3)", () => {
    const slate = MACRO_EVENTS.map((d) => toSlateEvent(d));
    const stats = { n: 0, hits: 0, brier: null, logLoss: null, baseRate: 0, meanForecast: 0, brierSkill: null, expectedHits: 0, zScore: null, buckets: [] };
    const tally = { v: 1, updatedAt: Date.UTC(2026, 10, 1), events: [], overall: stats, informative: stats, usd: { expected: 0, realized: 0, total: 0 } } as unknown as CalibrationTally;
    const c = calibrationFromTally(tally, slate, Date.UTC(2026, 11, 3, 15));
    expect(c.events.find((e) => e.slug === "cpi-2026-11-10")?.state).toBe("untracked");
    expect(c.events.find((e) => e.slug === "jobs-2026-12-04")?.state).toBe("upcoming");
    expect(c.events.filter((e) => e.state === "upcoming").every((e) => Date.parse(e.at) > Date.UTC(2026, 11, 3, 15))).toBe(true);
  });
});
