import { describe, expect, it } from "vitest";
import { moveAfter, parseHourBars } from "./history";

const H = 3600_000;

describe("parseHourBars", () => {
  it("uses mark prices, falls back to trade prices and drops junk", () => {
    const bars = parseHourBars([
      { time: 2 * H, markClose: 101, markLow: 99, markHigh: 103 },
      { time: H, close: 100, low: 98, high: 102 },
      { time: 3 * H, markClose: 0 },
      { time: 4 * H, markClose: 104 },
    ]);
    expect(bars).toEqual([
      [H, 100, 98, 102],
      [2 * H, 101, 99, 103],
      [4 * H, 104, 104, 104],
    ]);
  });
});

describe("moveAfter", () => {
  const bars = parseHourBars([
    { time: 0, markClose: 100, markLow: 100, markHigh: 100 },
    { time: H, markClose: 98, markLow: 96.5, markHigh: 100.5 },
    { time: 2 * H, markClose: 99, markLow: 97, markHigh: 99.5 },
  ]);
  it("returns the largest signed excursion in the hour after the release", () => {
    expect(moveAfter(bars, H)).toBeCloseTo(-0.035, 6);
  });
  it("is null with no bar before the release", () => {
    expect(moveAfter(bars, 0)).toBeNull();
  });
});
