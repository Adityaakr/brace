import { describe, expect, it } from "vitest";
import raw from "./__fixtures__/ticker-events.json";
import { parseEvents } from "./parse";
import { eventHeadline, lowerBound, mergeTicker, usd, worldTickerItems, worldUnavailable, type TickerItem } from "./ticker";
import type { WorldEvent } from "./types";

/** 12:21:40 UTC on Dec 8, 2026: inside the 12:00 hourly round, 5-minute round closed. */
const NOW = 1_796_732_500_000;

const byCategory = Object.entries(raw.categories).map(([category, v]) => ({ category, events: parseEvents(v) }));
const ev = (ticker: string): WorldEvent => byCategory.flatMap((c) => c.events).find((e) => e.ticker === ticker)!;
const items = worldTickerItems(byCategory, NOW);
const item = (key: string) => items.find((i) => i.key === key);

describe("World strip headlines (real listings, Dec 8 2026)", () => {
  it("exclusive outcomes: the likeliest at its own mid", () => {
    expect(eventHeadline(ev("WXFEDTARGET-26DEC"))).toBe("25 bps increase 97%");
    expect(eventHeadline(ev("WXFEDCUTS-26YE"))).toBe("Exactly 0 cuts 99%");
  });

  it("one market: Yes and its odds", () => {
    expect(eventHeadline(ev("WXSPXPOS-26YE"))).toBe("Yes 84%");
    expect(eventHeadline(ev("WXRECESS-26YE"))).toBe("Yes 2%");
  });

  it("ranges of one number: most likely bucket and the median", () => {
    expect(eventHeadline(ev("WXSPX-26YE"))).toMatch(/^Most likely [\d,.]+ to [\d,.]+ \(\d+%\)(, median [\d,.]+ to [\d,.]+)?$/);
    expect(eventHeadline(ev("WXSPACEXLAUNCH-26YE"))).toMatch(/^Most likely 140-159 \(\d+%\)/);
  });

  it("thresholds: the live rung nearest even odds", () => {
    expect(eventHeadline(ev("WXCPIMAX-26YE"))).toMatch(/^Above \d+\.\d% \d+%$/);
    expect(eventHeadline(ev("WXWTIMAX-26YE"))).toMatch(/^\$\d+\.\d+ or above \d+%$/);
  });

  it("nothing quoted: no item, never a guessed number", () => {
    expect(eventHeadline(ev("WXLAYOFFS-26YE"))).toBeNull();
    expect(eventHeadline(ev("WXBTCYR-26LOW"))).toBeNull();
    expect(item("world:WXLAYOFFS-26YE")).toBeUndefined();
    expect(item("world:WXBTCYR-26LOW")).toBeUndefined();
  });
});

describe("worldTickerItems", () => {
  it("every item is World's, links to its market on world.xyz and is live", () => {
    expect(items.length).toBeGreaterThan(10);
    for (const i of items) {
      expect(i.source).toBe("world");
      expect(i.label).toBe("World");
      expect(i.url).toMatch(/^https:\/\/world\.xyz\/event\/WX/);
      expect(i.stale).toBe(false);
      expect(i.headline).toMatch(/\d%/);
    }
  });

  it("economics first with the Fed decision leading, then crypto, then finance", () => {
    expect(items[0]!.key).toBe("world:WXFEDTARGET-26DEC");
    expect(items[0]!.topic).toBe("fed");
    const first = (prefix: string) => items.findIndex((i) => i.key.startsWith(prefix));
    expect(first("world:WXCPIMAX")).toBeLessThan(first("world:WXBTCYR"));
    expect(first("world:WXBTCYR")).toBeLessThan(first("world:WXSPX"));
  });

  it("hourly rounds of Brace's assets only, with the price to beat", () => {
    expect(item("world:WXSOL60M")).toMatchObject({ title: "SOL up or down this hour", headline: expect.stringMatching(/^Up \d+%, to beat \$60\.30$/) });
    expect(item("world:WXBTC60M")?.headline).toMatch(/to beat \$47,830$/);
    // 5-minute rounds and rounds on assets Brace does not trade are left out.
    expect(items.some((i) => /WXSOL5M|WXANT5M/.test(i.key))).toBe(false);
  });

  it("a round that has closed, or is in its last minute, is left out", () => {
    const late = worldTickerItems(byCategory, Date.UTC(2026, 11, 8, 12, 59, 30));
    expect(late.some((i) => i.key === "world:WXSOL60M")).toBe(false);
  });

  it("keeps the soonest meeting when a series lists several", () => {
    const fed = ev("WXFEDTARGET-26DEC");
    const later: WorldEvent = { ...fed, ticker: "WXFEDTARGET-27JAN", markets: fed.markets.map((m) => ({ ...m, closeTime: m.closeTime + 50 * 86_400_000 })) };
    const out = worldTickerItems([{ category: "economics", events: [later, fed] }], NOW);
    expect(out.filter((i) => i.topic === "fed").map((i) => i.key)).toEqual(["world:WXFEDTARGET-26DEC"]);
  });

  it("caps the count and tolerates an unknown category", () => {
    expect(worldTickerItems(byCategory, NOW, 4)).toHaveLength(4);
    expect(worldTickerItems([{ category: "weather", events: [] }], NOW)).toEqual([]);
  });
});

describe("mergeTicker", () => {
  const fedClose = ev("WXFEDTARGET-26DEC").markets[0]!.closeTime;
  const other = (over: Partial<TickerItem>): TickerItem => ({ key: "cpi", title: "CPI, year on year", headline: "Most likely 3.4% (33%)", source: "jupiter", label: "Jupiter", url: "https://jup.ag", stale: false, ...over });

  it("drops another source's copy of a question World answers (the same Fed meeting)", () => {
    const pmFed = other({ key: "fed", topic: "fed", title: "Fed decision", source: "polymarket", label: "Polymarket", closesAt: fedClose - 6 * 3600_000 });
    const out = mergeTicker(items, [pmFed, other({})]);
    expect(out.slice(0, items.length)).toEqual(items);
    expect(out.find((i) => i.key === "fed")).toBeUndefined();
    expect(out.at(-1)!.key).toBe("cpi");
  });

  it("keeps the other source when it is about a different meeting", () => {
    const nextFed = other({ key: "fed", topic: "fed", title: "Fed decision", closesAt: fedClose + 45 * 86_400_000 });
    expect(mergeTicker(items, [nextFed]).some((i) => i.key === "fed")).toBe(true);
  });

  it("drops a same-titled question from another source", () => {
    expect(mergeTicker(items, [other({ key: "x", title: "S&P 500 Finishes 2026 Positive" })]).some((i) => i.key === "x")).toBe(false);
  });

  it("World unavailable: one honest line, and every other source still shows", () => {
    const pmFed = other({ key: "fed", topic: "fed", title: "Fed decision", closesAt: fedClose });
    const out = mergeTicker([worldUnavailable()], [pmFed, other({})]);
    expect(out.map((i) => i.key)).toEqual(["world:unavailable", "fed", "cpi"]);
    expect(out[0]).toMatchObject({ stale: true, source: "world", headline: "Source unavailable" });
  });

  it("no World (no key on this deployment): the other sources unchanged", () => {
    const others = [other({}), other({ key: "fed", topic: "fed" })];
    expect(mergeTicker([], others)).toEqual(others);
  });
});

describe("helpers", () => {
  it("lowerBound reads ranges, thresholds and suffixes", () => {
    expect(lowerBound("7,200 to 7,399.99")).toBe(7200);
    expect(lowerBound("Below $45,000")).toBe(-Infinity);
    expect(lowerBound("More than $1.4T")).toBe(1.4e12);
    expect(lowerBound("Gemini (Google)")).toBeNull();
  });

  it("usd keeps cents under $1,000 and four places under $1", () => {
    expect(usd(47830.17)).toBe("$47,830");
    expect(usd(60.30442695193)).toBe("$60.30");
    expect(usd(0.79971)).toBe("$0.7997");
  });
});
