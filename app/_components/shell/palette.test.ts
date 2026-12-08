import { describe, expect, it } from "vitest";
import { addRecent, buildSections, countdown, flatten, highlight, marketHit, moveSelection, parseRecent, score, type SearchIndex } from "./palette";

const NOW = Date.UTC(2026, 11, 8, 12);
const IDX: SearchIndex = {
  markets: [
    { s: "BTC", n: "Bitcoin", c: "crypto", p: 92_000, ch: 0.012 },
    { s: "SOL", n: "Solana", c: "crypto", p: 140.5, ch: -0.03, l: "https://cdn/sol.svg", k: "#9945ff" },
    { s: "NVDA", n: "NVIDIA", c: "equities", p: 180, ch: 0.004 },
    { s: "SOLX", n: "Solx index", c: "crypto", p: 1, ch: null },
    { s: "ETH", n: "Ethereum", c: "crypto", p: 3100, ch: 0.02 },
    { s: "XAU", n: "Gold", c: "commodities", p: 2650, ch: 0 },
  ],
  events: [
    { id: "old", h: "/e/old", t: "Old CPI", at: NOW - 2 * 3600_000, cat: "inflation", imp: "high" },
    { id: "cpi", h: "/e/cpi", t: "US CPI (Nov)", at: NOW + 3 * 3600_000, cat: "inflation", imp: "high" },
    { id: "fed-2026-12-09", h: "/e/fed-2026-12-09", t: "Fed decision", at: NOW + 86_400_000, cat: "rates", imp: "high" },
    { id: "nvda", h: "/e/nvda", t: "NVIDIA earnings", at: NOW + 5 * 86_400_000, cat: "earnings", imp: "medium" },
  ],
  world: [
    { id: "WXSOL", kind: "updown", t: "SOL Up or Down", h: "/trade/SOL#world-rounds-SOL", a: "SOL", o: { label: "Up · 1h", p: 0.63 }, at: NOW + 600_000 },
    { id: "WXBTC", kind: "updown", t: "BTC Up or Down", h: "/trade/BTC#world-rounds-BTC", a: "BTC", o: null, at: null },
    { id: "WXFEDTARGET-26DEC", kind: "event", t: "Fed decision", h: "/e/fed-2026-12-09#world", a: null, o: { label: "No change", p: 0.9 }, at: NOW + 86_400_000 },
  ],
};

describe("search palette: grouping", () => {
  it("groups a query's results as Markets, World, Events, Pages, in that order", () => {
    const secs = buildSections(IDX, "sol", NOW);
    expect(secs.map((s) => s.group)).toEqual(["Markets", "World"]);
    // Exact symbol first, then symbol prefix.
    expect(secs[0]!.hits.map((h) => h.title)).toEqual(["SOL", "SOLX"]);
    expect(secs[1]!.hits.map((h) => h.title)).toEqual(["SOL Up or Down"]);
  });

  it("puts a release under Events and its World market under World", () => {
    const secs = buildSections(IDX, "fed", NOW);
    expect(secs.map((s) => s.group)).toEqual(["World", "Events"]);
    expect(secs.find((s) => s.group === "World")!.hits[0]).toMatchObject({ kind: "world", href: "/e/fed-2026-12-09#world", odds: { label: "No change", p: 0.9 } });
    expect(secs.find((s) => s.group === "Events")!.hits[0]).toMatchObject({ kind: "event", href: "/e/fed-2026-12-09", impact: "high" });
  });

  it("matches \"world\" to every World market", () => {
    const world = buildSections(IDX, "world", NOW).find((s) => s.group === "World");
    expect(world?.hits).toHaveLength(3);
  });

  it("leaves out events that ended over an hour ago", () => {
    const ev = buildSections(IDX, "cpi", NOW).find((s) => s.group === "Events");
    expect(ev?.hits.map((h) => h.key)).toEqual(["e:cpi"]);
  });

  it("matches pages by name", () => {
    expect(buildSections(IDX, "portf", NOW)).toEqual([{ group: "Pages", hits: [expect.objectContaining({ href: "/portfolio" })], more: 0 }]);
  });

  it("caps each group and counts the rest", () => {
    const many: SearchIndex = { markets: Array.from({ length: 20 }, (_, i) => ({ s: `AB${i}`, n: `Alpha ${i}`, c: "crypto", p: 1, ch: 0 })), events: [] };
    const m = buildSections(many, "ab", NOW)[0]!;
    expect(m.hits).toHaveLength(6);
    expect(m.more).toBe(14);
  });

  it("with no query, shows recent picks first, then suggestions in every group", () => {
    const recent = [marketHit(IDX.markets[2]!)];
    const secs = buildSections(IDX, "", NOW, recent);
    expect(secs.map((s) => s.group)).toEqual(["Recent", "Markets", "World", "Events", "Pages"]);
    expect(secs[0]!.hits[0]).toMatchObject({ group: "Recent", title: "NVDA" });
    expect(secs[1]!.hits[0]!.title).toBe("BTC");
  });

  it("without the index (loading or failed), still offers the pages", () => {
    expect(buildSections(null, "", NOW).map((s) => s.group)).toEqual(["Pages"]);
  });

  it("a deployment with no World key has no World group", () => {
    const { world: _w, ...noWorld } = IDX;
    void _w;
    expect(buildSections(noWorld, "", NOW).map((s) => s.group)).not.toContain("World");
  });

  it("flattens sections in display order for the arrow keys", () => {
    const flat = flatten(buildSections(IDX, "sol", NOW));
    expect(flat.map((h) => h.key)).toEqual(["m:SOL", "m:SOLX", "w:WXSOL"]);
  });
});

describe("search palette: keyboard", () => {
  it("arrows move and wrap at both ends", () => {
    expect(moveSelection("ArrowDown", 0, 3)).toBe(1);
    expect(moveSelection("ArrowDown", 2, 3)).toBe(0);
    expect(moveSelection("ArrowUp", 0, 3)).toBe(2);
    expect(moveSelection("ArrowUp", 2, 3)).toBe(1);
  });
  it("Home, End and page keys jump", () => {
    expect(moveSelection("Home", 7, 10)).toBe(0);
    expect(moveSelection("End", 0, 10)).toBe(9);
    expect(moveSelection("PageDown", 7, 10)).toBe(9);
    expect(moveSelection("PageUp", 3, 10)).toBe(0);
  });
  it("ignores other keys and empty lists", () => {
    expect(moveSelection("a", 0, 3)).toBeNull();
    expect(moveSelection("Enter", 0, 3)).toBeNull();
    expect(moveSelection("ArrowDown", 0, 0)).toBeNull();
  });
});

describe("search palette: text", () => {
  it("ranks exact symbol, then prefix, then word start, then contained", () => {
    expect(score("sol", "SOL")).toBe(0);
    expect(score("so", "SOL")).toBe(1);
    expect(score("cpi", "x", "US CPI")).toBe(2);
    expect(score("pi", "x", "US CPI")).toBe(3);
    expect(score("zz", "SOL", "Solana")).toBeNull();
  });
  it("highlights the first match, case kept", () => {
    expect(highlight("NVIDIA earnings", "earn")).toEqual([
      { text: "NVIDIA ", hit: false },
      { text: "earn", hit: true },
      { text: "ings", hit: false },
    ]);
    expect(highlight("Solana", "")).toEqual([{ text: "Solana", hit: false }]);
    expect(highlight("Solana", "xyz")).toEqual([{ text: "Solana", hit: false }]);
  });
  it("counts down in days, hours or minutes", () => {
    expect(countdown(NOW + (2 * 24 + 4) * 3600_000, NOW)).toBe("in 2d 4h");
    expect(countdown(NOW + (3 * 60 + 12) * 60_000, NOW)).toBe("in 3h 12m");
    expect(countdown(NOW + 8 * 60_000, NOW)).toBe("in 8m");
    expect(countdown(NOW + 20_000, NOW)).toBe("now");
    expect(countdown(NOW - 3600_000, NOW)).toBe("1h 0m ago");
  });
});

describe("search palette: recent picks", () => {
  it("keeps five, newest first, without duplicates", () => {
    let list = IDX.markets.slice(0, 5).map((m) => marketHit(m));
    list = addRecent(list, marketHit(IDX.markets[3]!));
    expect(list.map((h) => h.title)).toEqual(["SOLX", "BTC", "SOL", "NVDA", "ETH"]);
    list = addRecent(list, marketHit(IDX.markets[5]!));
    expect(list).toHaveLength(5);
    expect(list[0]).toMatchObject({ title: "XAU", group: "Recent" });
  });
  it("reads the stored list, refreshing prices from the index, and survives junk", () => {
    const stale = { ...marketHit(IDX.markets[1]!), price: 1 };
    const out = parseRecent(JSON.stringify([stale, { nope: 1 }]), IDX);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ title: "SOL", price: 140.5, group: "Recent" });
    expect(parseRecent("{", IDX)).toEqual([]);
    expect(parseRecent(null, IDX)).toEqual([]);
  });
});
