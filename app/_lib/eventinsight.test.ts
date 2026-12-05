import { describe, expect, it } from "vitest";
import type { CalendarRow, Impact } from "@/lib/calendar";
import type { CrowdMarket } from "@/lib/crowd";
import type { RawMarket } from "@/lib/phoenix/api";
import marketsJson from "@/lib/phoenix/__fixtures__/markets.json";
import { parseMarkets } from "@/lib/phoenix/markets";
import type { BoardAggregate } from "@/lib/receipts/model";
import {
  consensusRead,
  crowdRead,
  dayChange,
  historyRead,
  leaderRef,
  leadOutcome,
  levOf,
  meaning,
  noCrowdNote,
  parseFigure,
  perpLines,
  pickOdds,
  rankMoved,
  riskiest,
  thin,
  venueRead,
  heatLevel,
  weekStrip,
  type CrowdRead,
  type PerpLine,
} from "./eventinsight";
import { clearRiskMemo, riskMemoSize, riskThrough } from "./eventrisk";

const H = 3600_000;
const DAY = 24 * H;
const NOW = Date.UTC(2026, 11, 5, 15); // Sat Dec 5, 10:00 ET

const row = (p: Partial<CalendarRow> & { id: string }): CalendarRow => ({
  kind: "cpi",
  category: "inflation",
  title: p.id,
  short: p.id,
  at: NOW + DAY,
  timeKnown: true,
  impact: "high",
  moves: { classes: ["crypto"], symbols: [] },
  source: { name: "test", url: "https://example.com" },
  verified: "official",
  ...p,
});

const perp = (symbol: string, ladder: [number, number, number][], extra: Partial<PerpLine> = {}): PerpLine => ({
  symbol,
  name: symbol,
  assetClass: "crypto",
  move: 0.015,
  oiUsd: 1e6,
  maxLeverage: ladder.at(-1)![0],
  ladder: ladder.map(([leverage, long, short]) => ({ leverage, long, short })),
  safe: 8,
  ...extra,
});

const crowd = (over: Partial<CrowdRead> = {}): CrowdRead => ({
  source: "polymarket",
  url: "https://polymarket.com/x",
  question: "Fed decision in December?",
  shape: "categorical",
  headline: "25 bps increase 97%",
  volumeUsd: 1e8,
  stale: false,
  top: [
    { label: "25 bps increase", prob: 0.97 },
    { label: "No change", prob: 0.018 },
  ],
  change24h: null,
  spark: null,
  ...over,
  // The lead is the favourite unless a test names it (binary markets).
  lead: over.lead ?? over.top?.[0] ?? { label: "25 bps increase", prob: 0.97 },
});

describe("leverage", () => {
  it("reads ?lev= and defaults to 20x", () => {
    expect(levOf("5")).toBe(5);
    expect(levOf("max")).toBe("max");
    expect(levOf("50")).toBe(20);
    expect(levOf(undefined)).toBe(20);
  });

  it("picks the highest computed leverage at or under the choice, or the market max", () => {
    const ladder = [
      { leverage: 5, long: 0, short: 0 },
      { leverage: 10, long: 0.02, short: 0.05 },
    ];
    expect(pickOdds(ladder, 20)).toMatchObject({ leverage: 10, worst: 0.05 });
    expect(pickOdds(ladder, 5)).toMatchObject({ leverage: 5, worst: 0 });
    expect(pickOdds(ladder, "max")).toMatchObject({ leverage: 10 });
    expect(pickOdds([], 20)).toBeNull();
  });

  it("riskiest is the worst side at that leverage, ties to the bigger market", () => {
    const a = perp("A", [
      [5, 0, 0],
      [10, 0.01, 0.02],
      [20, 0.05, 0.03],
    ]);
    const b = perp(
      "B",
      [
        [5, 0.001, 0],
        [10, 0.04, 0.01],
      ],
      { oiUsd: 5e6 },
    );
    expect(riskiest([a, b], 20)!.line.symbol).toBe("A");
    expect(riskiest([a, b], 10)!.line.symbol).toBe("B");
    expect(riskiest([], 20)).toBeNull();
  });
});

describe("forecasts", () => {
  it("parses released figures with their unit", () => {
    expect(parseFigure("0.3%")).toEqual({ value: 0.3, unit: "%" });
    expect(parseFigure("150K")).toEqual({ value: 150_000, unit: "K" });
    expect(parseFigure("-0.1%")).toEqual({ value: -0.1, unit: "%" });
    expect(parseFigure("1,234")).toEqual({ value: 1234, unit: "" });
    expect(parseFigure("n/a")).toBeNull();
    expect(parseFigure(undefined)).toBeNull();
  });

  it("compares consensus with the prior print only in the same unit", () => {
    expect(consensusRead({ consensus: "0.3%", prior: "0.2%" })!.dir).toBe("up");
    expect(consensusRead({ consensus: "92K", prior: "165K" })!.dir).toBe("down");
    expect(consensusRead({ consensus: "53.4", prior: "53.4" })!.dir).toBe("flat");
    expect(consensusRead({ consensus: "0.3%", prior: "150K" })!.dir).toBeNull();
    expect(consensusRead({})).toBeNull();
  });
});

describe("the crowd", () => {
  const pts = (ps: number[], step = H) => ps.map((p, i) => ({ t: NOW - (ps.length - 1 - i) * step, p }));

  it("measures the leader's move over a day from its own history", () => {
    const hist = pts(Array.from({ length: 30 }, (_, i) => (i <= 5 ? 0.5 : 0.6)));
    expect(dayChange(hist)).toBeCloseTo(0.1, 6);
    // Less than a day of history: no change, not a guess.
    expect(dayChange(pts([0.4, 0.5, 0.6]))).toBeNull();
    expect(dayChange([])).toBeNull();
  });

  it("thins history for the page and keeps the last point", () => {
    const hist = pts(Array.from({ length: 169 }, (_, i) => i / 1000));
    const t = thin(hist, 48);
    expect(t.length).toBeLessThanOrEqual(49);
    expect(t.at(-1)).toBe(0.168);
  });

  it("reads a market: top three live outcomes, the leader's history only from Polymarket", () => {
    const m: CrowdMarket = {
      id: "polymarket:1",
      source: "polymarket",
      topic: "fed",
      key: "fed",
      title: "Fed decision in December?",
      shape: "categorical",
      outcomes: [
        { label: "Hold", prob: 0.02, bid: null, ask: null, ref: "t2" },
        { label: "+25", prob: 0.95, bid: null, ask: null, ref: "t1" },
        { label: "+50", prob: 0.02, bid: null, ask: null, ref: "t3" },
        { label: "-25", prob: 0.01, bid: null, ask: null, ref: "t4", settled: true },
      ],
      headline: "+25 95%",
      volumeUsd: null,
      closesAt: null,
      url: "https://polymarket.com/x",
      asOf: NOW,
    };
    expect(leaderRef(m)).toBe("t1");
    expect(leaderRef({ ...m, source: "hyperliquid" })).toBeNull();
    const r = crowdRead(m, [])!;
    expect(r.top.map((o) => o.label)).toEqual(["+25", "Hold", "+50"]);
    expect(r.spark).toBeNull();
    expect(r.change24h).toBeNull();
    expect(crowdRead({ ...m, headline: "" }, [])).toBeNull();
  });

  it("reads a binary market by the question's side: Yes, or the earliest open deadline", () => {
    const yesNo: CrowdMarket = {
      id: "polymarket:avgo",
      source: "polymarket",
      topic: "earnings",
      key: "avgo-eps",
      title: "Broadcom beats EPS estimate",
      shape: "binary",
      outcomes: [
        { label: "Yes", prob: 0.4, bid: null, ask: null, ref: "yes" },
        { label: "No", prob: 0.6, bid: null, ask: null, ref: "no" },
      ],
      headline: "Yes 40%",
      volumeUsd: null,
      closesAt: null,
      url: "https://polymarket.com/x",
      asOf: NOW,
    };
    expect(leadOutcome(yesNo)!.label).toBe("Yes");
    expect(leaderRef(yesNo)).toBe("yes");
    const r = crowdRead(yesNo, [])!;
    expect(r.lead).toEqual({ label: "Yes", prob: 0.4 });
    expect(r.top.map((o) => o.label)).toEqual(["Yes", "No"]);
    const deadlines: CrowdMarket = {
      ...yesNo,
      key: "shutdown",
      title: "US government shutdown",
      outcomes: [
        { label: "By December 5", prob: 1, bid: null, ask: null, ref: "d5", settled: true },
        { label: "By December 12", prob: 0.2, bid: null, ask: null, ref: "d12" },
        { label: "By January 30", prob: 0.45, bid: null, ask: null, ref: "j30" },
      ],
      headline: "By December 12: 20%",
    };
    expect(leaderRef(deadlines)).toBe("d12");
    expect(crowdRead(deadlines, [])!.top.map((o) => o.label)).toEqual(["By December 12", "By January 30"]);
  });

  it("says why a row has no crowd odds instead of claiming none exist", () => {
    expect(noCrowdNote({ at: NOW + DAY }, NOW)).toBe("No prediction market prices this one.");
    expect(noCrowdNote({ crowdKey: "fed", at: NOW + DAY }, NOW)).toBe("Crowd odds are unavailable right now.");
    expect(noCrowdNote({ crowdKey: "fed", at: NOW + 20 * DAY }, NOW, 14 * DAY)).toBe("Crowd odds load two weeks out.");
    expect(noCrowdNote({ crowdKey: "fed", at: NOW - 3 * H }, NOW)).toBe("Its prediction market has closed.");
  });
});

describe("history", () => {
  it("has past reactions for the prints the study covers", () => {
    const h = historyRead(row({ id: "fed", kind: "fomc" }))!;
    expect(h.noun).toBe("Fed decisions");
    expect(h.assets.map((a) => a.asset)).toEqual(["BTC", "ETH", "SOL"]);
    for (const a of h.assets) {
      expect(a.n).toBeGreaterThanOrEqual(10);
      expect(a.max).toBeGreaterThanOrEqual(a.p75);
      expect(a.p75).toBeGreaterThanOrEqual(a.median);
      expect(a.last.length).toBeLessThanOrEqual(8);
    }
  });

  it("says not enough history rather than inventing one", () => {
    expect(historyRead(row({ id: "avgo", kind: "earnings", moves: { classes: ["equities"], symbols: ["AVGO"] } }))).toBeNull();
    expect(historyRead(row({ id: "claims", kind: "claims" }))).toBeNull();
    // A CPI row that moves no crypto: the study is on BTC, ETH and SOL only.
    expect(historyRead(row({ id: "cpi-fx", kind: "cpi", moves: { classes: ["fx"], symbols: [] } }))).toBeNull();
  });
});

describe("the venue", () => {
  const board = (over: Partial<BoardAggregate> = {}): BoardAggregate => ({
    traders: 75,
    positions: 613,
    oiUsd: 16.9e6,
    atRiskUsd: 0,
    atRiskPositions: 0,
    atRiskTraders: 0,
    threshold: 0.25,
    expectedLiqUsd: 777,
    expectedLiqUsdQuiet: 12,
    expectedLiquidations: 1,
    expectedLiquidationsQuiet: 0,
    bands: [],
    bySymbol: [
      { symbol: "SOL", positions: 1, oiUsd: 1, longUsd: 1, shortUsd: 0, atRiskUsd: 0, expectedLiqUsd: 119, expectedLiqUsdQuiet: 1 },
      { symbol: "BTC", positions: 1, oiUsd: 1, longUsd: 1, shortUsd: 0, atRiskUsd: 0, expectedLiqUsd: 432, expectedLiqUsdQuiet: 1 },
      { symbol: "GOLD", positions: 1, oiUsd: 1, longUsd: 1, shortUsd: 0, atRiskUsd: 0, expectedLiqUsd: 0, expectedLiqUsdQuiet: 0 },
    ],
    top: [],
    ...over,
  });

  it("ranks where the modeled liquidations sit and drops markets with none", () => {
    const v = venueRead({ board: board(), at: NOW, source: "venue" })!;
    expect(v.top.map((t) => t.symbol)).toEqual(["BTC", "SOL"]);
    expect(venueRead({ board: board({ positions: 0 }), at: NOW, source: "venue" })).toBeNull();
    expect(venueRead(null)).toBeNull();
  });
});

describe("what it means", () => {
  const sol = perp(
    "SOL",
    [
      [5, 0, 0],
      [10, 0.0001, 0.0002],
      [20, 0.099, 0.08],
      [25, 0.23, 0.2],
    ],
    { safe: 14 },
  );
  const calm = perp(
    "BTC",
    [
      [5, 0, 0],
      [10, 0, 0],
      [20, 0.003, 0.001],
    ],
    { move: 0.011 },
  );

  it("leads with a near-certain crowd, then the riskiest market and the leverage that keeps it under 1%", () => {
    const s = meaning({ crowd: crowd(), cons: null, hist: null, perps: [calm, sol], lev: 20 });
    expect(s).toBe(
      "The crowd is all but sure: 25 bps increase at 97%, so only a surprise moves price. SOL at 20x carries 9.9% liq odds through it; staying under 1% means 14x or less.",
    );
  });

  it("names a split crowd and a day's move past three points", () => {
    const s = meaning({
      crowd: crowd({
        top: [
          { label: "Hold", prob: 0.5 },
          { label: "Cut", prob: 0.45 },
        ],
        change24h: -0.05,
      }),
      cons: null,
      hist: null,
      perps: [calm],
      lev: 20,
    });
    expect(s).toContain("The crowd is split: Hold 50%, Cut 45%, down 5.0 pts in a day.");
    expect(s).toContain("none of the markets it moves most tops 1% liq odds; the biggest typical swing is BTC ±1.1%.");
  });

  it("reads buckets as the most likely print and binary questions with their text", () => {
    const b = meaning({
      crowd: crowd({
        shape: "buckets",
        top: [
          { label: "3.7%", prob: 0.44 },
          { label: "3.6%", prob: 0.26 },
        ],
      }),
      cons: null,
      hist: null,
      perps: [],
      lev: 20,
    });
    expect(b.startsWith("The crowd's most likely print is 3.7% (44%), then 3.6% (26%).")).toBe(true);
    const y = meaning({
      crowd: crowd({
        shape: "binary",
        question: "Broadcom beats EPS estimate",
        lead: { label: "Yes", prob: 0.4 },
        top: [
          { label: "Yes", prob: 0.4 },
          { label: "No", prob: 0.6 },
        ],
        change24h: -0.05,
      }),
      cons: null,
      hist: null,
      perps: [],
      lev: 20,
    });
    // The Yes side and its own day's move, even with No the favourite.
    expect(y.startsWith('The crowd puts "Broadcom beats EPS estimate" at 40%, down 5.0 pts in a day.')).toBe(true);
    // A cumulative deadline market quotes its earliest open deadline, the one its headline names.
    const d = meaning({
      crowd: crowd({
        shape: "binary",
        question: "US government shutdown",
        lead: { label: "By December 12", prob: 0.2 },
        top: [
          { label: "By December 12", prob: 0.2 },
          { label: "By January 30", prob: 0.45 },
        ],
      }),
      cons: null,
      hist: null,
      perps: [],
      lev: 20,
    });
    expect(d.startsWith('The crowd puts "US government shutdown" by December 12 at 20%.')).toBe(true);
  });

  it("falls back to forecasters, then to past reactions, and never invents a market", () => {
    expect(meaning({ crowd: null, cons: consensusRead({ consensus: "0.3%", prior: "0.2%" }), hist: null, perps: [], lev: 20 })).toBe(
      "Forecasters expect 0.3%, up from 0.2%. No Phoenix market is priced off it.",
    );
    const hist = historyRead(row({ id: "cpi", kind: "cpi" }));
    expect(meaning({ crowd: null, cons: null, hist, perps: [], lev: 20 })).toMatch(/^BTC has swung a median [\d.]+% in the hour after the last \d+ CPI prints \(worst [\d.]+%\)\./);
  });

  it("says when the odds are at a market's own lower maximum", () => {
    const capped = perp(
      "ARB",
      [
        [5, 0.01, 0],
        [10, 0.06, 0.02],
        [15, 0.17, 0.1],
      ],
      { safe: 4.6 },
    );
    expect(meaning({ crowd: null, cons: null, hist: null, perps: [capped], lev: "max" })).toContain("ARB at its 15x max carries 17% liq odds");
    expect(meaning({ crowd: null, cons: null, hist: null, perps: [capped], lev: 20 })).toContain("ARB at its 15x max carries 17%");
    expect(meaning({ crowd: null, cons: null, hist: null, perps: [capped], lev: 10 })).toContain("ARB at 10x carries 6.0%");
  });
});

describe("the fortnight", () => {
  it("fourteen New York days from today, with load, highest impact first", () => {
    const at = (d: number, h: number) => Date.UTC(2026, 11, d, h);
    const rows = [
      row({ id: "a", short: "Claims", at: at(10, 13), impact: "low" as Impact }),
      row({ id: "b", short: "CPI", at: at(10, 13), impact: "high" }),
      row({ id: "c", short: "PPI", at: at(10, 14), impact: "medium" }),
      row({ id: "far", short: "Far", at: at(30, 14), impact: "high" }),
    ];
    const cells = weekStrip(rows, NOW);
    expect(cells).toHaveLength(14);
    expect(cells[0]!).toMatchObject({ key: "2026-12-05", dow: "Sat", today: true, count: 0, heat: 0 });
    const thu = cells.find((c) => c.key === "2026-12-10")!;
    expect(thu).toMatchObject({ count: 3, high: 1 });
    // The top two, highest impact first, with the time the strip prints.
    expect(thu.top.map((t) => t.short)).toEqual(["CPI", "PPI"]);
    expect(thu.top[0]).toMatchObject({ id: "b", at: at(10, 13), timeKnown: true, impact: "high" });
    expect(thu.heat).toBeCloseTo(4.3 / 7, 2);
    expect(thu.level).toBe(2);
    expect(cells[0]!.level).toBe(0);
    expect(cells.some((c) => c.top.some((t) => t.short === "Far"))).toBe(false);
  });

  it("orders a day's top events by impact, then by time", () => {
    const at = (h: number) => Date.UTC(2026, 11, 9, h);
    const rows = [
      row({ id: "boc", short: "BoC", at: at(15), impact: "medium" }),
      row({ id: "avgo", short: "AVGO", at: at(21), impact: "high" }),
      row({ id: "fed", short: "Fed", at: at(19), impact: "high" }),
    ];
    const wed = weekStrip(rows, NOW).find((c) => c.key === "2026-12-09")!;
    expect(wed.top.map((t) => t.short)).toEqual(["Fed", "AVGO"]);
    expect(wed.level).toBe(3);
  });

  it("steps the heat: quiet, light, busy, heavy", () => {
    expect(heatLevel(0, 0)).toBe(0);
    expect(heatLevel(0.04, 1)).toBe(1);
    expect(heatLevel(0.29, 2)).toBe(1);
    expect(heatLevel(0.43, 1)).toBe(2);
    expect(heatLevel(0.86, 2)).toBe(3);
    expect(heatLevel(1, 9)).toBe(3);
  });
});

describe("engine memo", () => {
  const info = parseMarkets(marketsJson as unknown as RawMarket[]);
  const sol = info.get("SOL")!;

  it("shares one engine result across rows of the same kind, whatever their date", () => {
    clearRiskMemo();
    const a = riskThrough(row({ id: "claims-1", kind: "claims", at: NOW + DAY }), sol);
    const b = riskThrough(row({ id: "claims-2", kind: "claims", at: NOW + 8 * DAY }), sol);
    expect(riskMemoSize()).toBe(1);
    expect(b.odds).toBe(a.odds);
    expect(b.eventId).toBe("claims-2");
    // A modeled kind is a different jump, so a different result.
    const cpi = riskThrough(row({ id: "cpi-1", kind: "cpi" }), sol);
    expect(riskMemoSize()).toBe(2);
    expect(cpi.odds.at(-1)!.long).toBeGreaterThan(a.odds.at(-1)!.long);
  });

  it("perp lines rank by dollars shaken and carry the ladder", () => {
    const markets = [...info.values()].map((m) => ({
      symbol: m.symbol,
      name: m.name,
      assetClass: m.assetClass ?? "crypto",
      oiUsd: m.symbol === "SOL" ? 5e6 : 1e5,
      maxLeverage: m.tiers[0]?.maxLeverage ?? 10,
    }));
    const r = row({ id: "cpi-2", kind: "cpi" });
    const ranked = rankMoved(r, markets, 3);
    expect(ranked.top[0]!.m.symbol).toBe("SOL");
    const { lines, moved } = perpLines(r, markets, info, 3);
    expect(lines).toHaveLength(Math.min(3, ranked.top.length));
    expect(moved).toBeGreaterThanOrEqual(lines.length);
    expect(lines[0]!.ladder.map((o) => o.leverage)).toEqual(expect.arrayContaining([5, 10]));
  });
});
