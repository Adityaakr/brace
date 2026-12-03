import { describe, expect, it } from "vitest";
import fed from "./__fixtures__/board-fed.json";
import payrolls from "./__fixtures__/board-payrolls.json";
import { mergeMissing, priceOf, summarize, type BoardEvent } from "./board";

type Ev = Parameters<typeof summarize>[0];

describe("prediction board", () => {
  it("prices a market at its quote mid, else the last trade", () => {
    expect(priceOf({ ticker: "a", yes_bid_dollars: "0.40", yes_ask_dollars: "0.44" })).toBeCloseTo(0.42);
    expect(priceOf({ ticker: "a", yes_bid_dollars: "0", yes_ask_dollars: "0.44", last_price_dollars: "0.3" })).toBeCloseTo(0.3);
    expect(priceOf({ ticker: "a" })).toBeNull();
  });

  it("lists a mutually exclusive event's outcomes by price", () => {
    const ev = summarize((fed as { events: Ev[] }).events[0]!, { series: "KXFEDDECISION", group: "rates", take: 1 })!;
    expect(ev.kind).toBe("outcomes");
    expect(ev.lines.length).toBeGreaterThan(0);
    expect(ev.lines.length).toBeLessThanOrEqual(3);
    for (let i = 1; i < ev.lines.length; i++) expect(ev.lines[i - 1]!.p).toBeGreaterThanOrEqual(ev.lines[i]!.p);
    expect(ev.url).toBe("https://kalshi.com/markets/kxfeddecision");
  });

  it("reduces a cumulative ladder to its implied median and the strikes around it", () => {
    const ev = summarize((payrolls as { events: Ev[] }).events[0]!, { series: "KXPAYROLLS", group: "jobs", take: 1, unit: "jobs" })!;
    expect(ev.kind).toBe("ladder");
    expect(ev.median).toMatch(/k$|^-?\d/);
    expect(ev.lines.length).toBeGreaterThanOrEqual(2);
  });

  it("interpolates the median between the strikes that straddle 50%", () => {
    const ev = summarize(
      {
        event_ticker: "X-1",
        series_ticker: "X",
        title: "t",
        mutually_exclusive: false,
        markets: [
          { ticker: "a", floor_strike: 100, last_price_dollars: "0.9" },
          { ticker: "b", floor_strike: 200, last_price_dollars: "0.7" },
          { ticker: "c", floor_strike: 300, last_price_dollars: "0.3" },
        ],
      },
      { series: "X", group: "jobs", take: 1 },
    )!;
    expect(ev.median).toBe("250");
  });

  it("returns null when nothing is priced", () => {
    expect(summarize({ event_ticker: "Y", series_ticker: "Y", title: "t", mutually_exclusive: true, markets: [{ ticker: "a" }] }, { series: "Y", group: "sports", take: 1 })).toBeNull();
  });
});

describe("mergeMissing", () => {
  const ev = (series: string) => ({ series, ticker: series }) as BoardEvent;
  it("carries a series that failed this time from the last good board", () => {
    const prev = { at: 1, events: [ev("KXFEDDECISION"), ev("KXCPI")], missing: [] };
    const next = { at: 2, events: [ev("KXCPI")], missing: ["KXFEDDECISION", "KXU3"] };
    const out = mergeMissing(next, prev);
    expect(out.events.map((e) => e.series).sort()).toEqual(["KXCPI", "KXFEDDECISION"]);
    expect(out.missing).toEqual(["KXU3"]);
  });
  it("is the new board when nothing is missing or there is no previous one", () => {
    const next = { at: 2, events: [ev("KXCPI")], missing: [] };
    expect(mergeMissing(next, undefined)).toBe(next);
  });
});
