import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { newIoStats } from "./io";
import {
  impliedJumpSd,
  type KalshiEventRaw,
  marketOddsForRelease,
  pickEventForRelease,
  summariseEvent,
  summariseLadder,
} from "./kalshi";

const load = (series: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`./__fixtures__/kalshi-${series}.json`, import.meta.url)), "utf8")) as {
    events: KalshiEventRaw[];
  };

const JOBS = Date.UTC(2026, 11, 4, 13, 30);
const FED = Date.UTC(2026, 11, 9, 19, 0);

describe("pickEventForRelease", () => {
  it("picks November payrolls for the Dec 4 print", () => {
    expect(pickEventForRelease(load("KXPAYROLLS").events, JOBS)?.event_ticker).toBe("KXPAYROLLS-26NOV");
  });
  it("picks the December decision for the Dec 9 Fed", () => {
    expect(pickEventForRelease(load("KXFEDDECISION").events, FED)?.event_ticker).toBe("KXFEDDECISION-26DEC");
  });
  it("returns null when everything closed before the release", () => {
    expect(pickEventForRelease(load("KXPAYROLLS").events, Date.UTC(2030, 0, 1))).toBeNull();
  });
});

describe("summariseEvent", () => {
  it("reads the Fed board as outcomes, most likely first", () => {
    const e = pickEventForRelease(load("KXFEDDECISION").events, FED)!;
    const s = summariseEvent("KXFEDDECISION", e, "outcomes", 0);
    expect(s.outcomes![0]!.label).toBe("Hike 25bps");
    expect(s.outcomes![0]!.mid).toBeCloseTo(0.945, 5);
    expect(s.note).toMatch(/Information only/);
  });

  it("reads payrolls as a monotone ladder with a median", () => {
    const e = pickEventForRelease(load("KXPAYROLLS").events, JOBS)!;
    const s = summariseEvent("KXPAYROLLS", e, "ladder", 0);
    const pts = s.ladder!.points;
    for (let i = 1; i < pts.length; i++) expect(pts[i]!.pAbove).toBeLessThanOrEqual(pts[i - 1]!.pAbove);
    expect(s.ladder!.median).toBeGreaterThan(80_000);
    expect(s.ladder!.median).toBeLessThan(110_000);
  });
});

describe("summariseLadder", () => {
  it("cleans non-monotone books and finds quantiles", () => {
    const m = (k: number, bid: string, ask: string) => ({
      ticker: `T${k}`,
      event_ticker: "E",
      strike_type: "greater",
      floor_strike: k,
      yes_bid_dollars: bid,
      yes_ask_dollars: ask,
      close_time: "2026-12-04T14:00:00Z",
    });
    const s = summariseLadder([m(90, "0.95", "0.97"), m(95, "0.80", "0.86"), m(100, "0.48", "0.52"), m(105, "0.55", "0.57"), m(110, "0.05", "0.07")]);
    expect(s.points.map((p) => p.pAbove)).toEqual([0.96, 0.83, 0.53, 0.53, 0.06]);
    expect(s.quoted).toBe(5);
    expect(s.median).toBeGreaterThan(100);
    expect(s.sdLog).toBeGreaterThan(0);
  });

  it("derives a jump size only when the ladder is liquid enough", () => {
    const ladder = { points: [], quoted: 6, median: 100, q16: 98, q84: 102, sdLog: 0.02 };
    const j = impliedJumpSd(ladder, 30, 0.7)!;
    expect(j).toBeGreaterThan(0.015);
    expect(j).toBeLessThan(0.02);
    expect(impliedJumpSd({ ...ladder, quoted: 1 }, 30, 0.7)).toBeNull();
    expect(impliedJumpSd({ ...ladder, sdLog: 0.001 }, 30, 0.7)).toBe(0);
  });
});

describe("marketOddsForRelease", () => {
  it("fetches each relevant series sequentially and keeps going on errors", async () => {
    const fetchImpl = (async (url: string) => {
      const series = new URL(url).searchParams.get("series_ticker")!;
      if (series === "KXBTCD") return new Response("down", { status: 404 });
      return new Response(JSON.stringify(load(series)));
    }) as typeof fetch;
    const stats = newIoStats();
    const { odds, errors } = await marketOddsForRelease("jobs", JOBS, { fetchImpl, stats, now: 0 });
    expect(odds.map((o) => o.series)).toEqual(["KXPAYROLLS", "KXSOLD"]);
    expect(errors).toHaveLength(1);
    expect(stats.calls).toBe(3);
  });
});
