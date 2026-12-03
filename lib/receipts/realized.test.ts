import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { newIoStats } from "./io";
import { type CandleBar, fetchCandles, firstTouch, summarisePath } from "./realized";

const load = (name: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`./__fixtures__/${name}`, import.meta.url)), "utf8")) as {
    bars: CandleBar[];
  };

// October CPI, released 2026-11-10 13:30 UTC. Window: 30 min before to 60 after.
const RELEASE = Date.UTC(2026, 10, 10, 13, 30);
const FROM = RELEASE - 30 * 60_000;
const TO = RELEASE + 60 * 60_000;

describe("summarisePath on the Nov 10 CPI print", () => {
  const sol = summarisePath("SOL", load("candles-SOL-20261110.json").bars, FROM, TO)!;

  it("finds the post-print low on mark prices", () => {
    expect(sol.coverage).toBe(1);
    expect(sol.bars).toHaveLength(90);
    expect(sol.low).toBe(82.94);
    expect(Date.parse(sol.lowAt)).toBeGreaterThanOrEqual(RELEASE);
    expect(sol.maxDownPct).toBeGreaterThan(0.015);
    expect(sol.maxDownPct).toBeLessThan(0.03);
  });

  it("detects touches for longs and shorts", () => {
    const longLiq = sol.startMark * (1 - 0.0306 / 2); // well inside the move
    expect(firstTouch(sol, "long", longLiq)).not.toBeNull();
    expect(firstTouch(sol, "long", sol.low - 0.01)).toBeNull();
    expect(firstTouch(sol, "short", sol.high + 0.01)).toBeNull();
    expect(firstTouch(sol, "short", sol.high)).not.toBeNull();
    expect(firstTouch(sol, "long", -1)).toBeNull();
  });

  it("returns null when no bar falls in the window", () => {
    expect(summarisePath("SOL", [], FROM, TO)).toBeNull();
  });
});

describe("fetchCandles", () => {
  it("follows pagination cursors and counts calls", async () => {
    const pages = [
      { bars: [{ time: 1, markLow: 1, markHigh: 2 }], page: { hasMore: true, nextCursor: "abc" } },
      { bars: [{ time: 2, markLow: 1, markHigh: 2 }], page: { hasMore: false } },
    ];
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(pages[urls.length - 1]));
    }) as typeof fetch;
    const stats = newIoStats();
    const bars = await fetchCandles("SOL", 0, 10, { fetchImpl, stats });
    expect(bars).toHaveLength(2);
    expect(urls[1]).toContain("cursor=abc");
    expect(stats.calls).toBe(2);
  });
});
