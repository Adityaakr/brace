import { describe, expect, it } from "vitest";
import type { VenueRisk } from "@/lib/phoenix/venue";
import type { BoardAggregate } from "@/lib/receipts/model";
import { VENUE_MAX_AGE_MS, venueNow } from "./landing";

const NOW = Date.UTC(2026, 11, 4, 11);
const H = 3600_000;

function board(over: Partial<BoardAggregate> = {}): BoardAggregate {
  return {
    traders: 87,
    positions: 613,
    oiUsd: 17_722_084,
    atRiskUsd: 5378,
    atRiskPositions: 1,
    atRiskTraders: 1,
    threshold: 0.25,
    expectedLiqUsd: 2176,
    expectedLiqUsdQuiet: 486,
    expectedLiquidations: 0.64,
    expectedLiquidationsQuiet: 0.12,
    bands: [
      { lo: 0, hi: 0.01, oiUsd: 17_716_370, positions: 610 },
      { lo: 0.01, hi: 0.05, oiUsd: 137, positions: 1 },
      { lo: 0.05, hi: 0.1, oiUsd: 0, positions: 0 },
      { lo: 0.1, hi: 0.25, oiUsd: 199, positions: 1 },
      { lo: 0.25, hi: 0.5, oiUsd: 5378, positions: 1 },
      { lo: 0.5, hi: 1, oiUsd: 0, positions: 0 },
    ],
    bySymbol: [
      { symbol: "EURUSD", positions: 5, oiUsd: 311_982, longUsd: 274_108, shortUsd: 37_874, atRiskUsd: 5378, expectedLiqUsd: 2126, expectedLiqUsdQuiet: 480 },
      { symbol: "JTO", positions: 6, oiUsd: 67_208, longUsd: 228, shortUsd: 66_981, atRiskUsd: 0, expectedLiqUsd: 40, expectedLiqUsdQuiet: 4 },
      { symbol: "SOL", positions: 9, oiUsd: 900_000, longUsd: 500_000, shortUsd: 400_000, atRiskUsd: 0, expectedLiqUsd: 0, expectedLiqUsdQuiet: 0 },
      { symbol: "BTC", positions: 20, oiUsd: 5_000_000, longUsd: 3_000_000, shortUsd: 2_000_000, atRiskUsd: 0, expectedLiqUsd: 9, expectedLiqUsdQuiet: 1 },
      { symbol: "ETH", positions: 20, oiUsd: 4_000_000, longUsd: 2_000_000, shortUsd: 2_000_000, atRiskUsd: 0, expectedLiqUsd: 3, expectedLiqUsdQuiet: 1 },
    ],
    top: [],
    ...over,
  } as BoardAggregate;
}

function scan(over: Partial<VenueRisk> = {}): VenueRisk {
  return {
    v: 1,
    scannedAt: NOW - 10 * 60_000,
    coverage: { authorities: 128, fetched: 128, failed: 0, withPositions: 87, positions: 613, oiUsd: 17_722_084, slot: 477_249_538 },
    events: [
      { event: { id: "fed-2026-12-09", kind: "fomc", title: "Fed decision", releaseAt: Date.UTC(2026, 11, 9, 19) }, board: board({ positions: 600 }) },
      { event: { id: "jobs-2026-12-04", kind: "jobs", title: "US jobs report (November)", releaseAt: Date.UTC(2026, 11, 4, 13, 30) }, board: board() },
    ],
    perf: { ms: 1, calls: 1, retries: 0 },
    errors: [],
    ...over,
  };
}

describe("venueNow", () => {
  it("picks the soonest release still ahead and folds the odds bands into four", () => {
    const v = venueNow(scan(), NOW)!;
    expect(v.event.id).toBe("jobs-2026-12-04");
    expect(v.slot).toBe(477_249_538);
    expect(v.board.positions).toBe(613);
    expect(v.board.notionalAbove25).toBe(5378);
    expect(v.board.bands.map((b) => [b.band, b.positions])).toEqual([
      ["calm", 610],
      ["watch", 1],
      ["danger", 1],
      ["critical", 1],
    ]);
    expect(v.board.bands.reduce((a, b) => a + b.notional, 0)).toBeCloseTo(17_722_084, -1);
    expect(v.expectedLiqUsdQuiet).toBe(486);
  });

  it("lists at most three markets by expected liquidated notional, none at zero", () => {
    expect(venueNow(scan(), NOW)!.symbols.map((x) => x.symbol)).toEqual(["EURUSD", "JTO", "BTC"]);
  });

  it("moves on to the next release once one has happened", () => {
    expect(venueNow(scan(), Date.UTC(2026, 11, 4, 14))!.event.id).toBe("fed-2026-12-09");
  });

  it("shows nothing without a scan, past releases or positions, or when the scan is over a day old", () => {
    expect(venueNow(null, NOW)).toBeNull();
    expect(venueNow(scan({ scannedAt: NOW - VENUE_MAX_AGE_MS - H }), NOW)).toBeNull();
    expect(venueNow(scan({ scannedAt: Date.UTC(2026, 11, 9, 20) }), Date.UTC(2026, 11, 9, 21))).toBeNull();
    expect(venueNow(scan({ events: [{ ...scan().events[1]!, board: board({ positions: 0 }) }] }), NOW)).toBeNull();
  });
});
