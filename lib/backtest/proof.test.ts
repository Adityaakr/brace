/**
 * The charts' data is the committed backtest, cut, never invented:
 *  1. docs/calibration/proof.json and moves.json are exactly what
 *     `pnpm backtest:charts` builds from the quotes and windows CSVs;
 *  2. their totals are backtest.json's totals;
 *  3. the view's calculations (running record, streaks, calibration error,
 *     heat steps, histogram bins) do what they say on small known inputs.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import moves from "@/docs/calibration/moves.json";
import { BACKTEST } from "./dataset";
import { binOf, buildMoves, buildProofData, median, missesOf, MOVE_EDGES, PROOF_LEVERAGE, PROOF_MARKETS, tierOf, type ProofRelease } from "./proof";
import { calibrationError, heatStep, metricGroups, PROOF, releasesIn, releaseStats, runningRecord } from "./proof-view";
import { parseQuotes, type QuoteRow } from "./quotes";
import { RELEASES } from "./releases";
import { parseWindows } from "./windows";

const DIR = join(process.cwd(), "docs/calibration");
const QUOTES = parseQuotes(readFileSync(join(DIR, "backtest-quotes.csv"), "utf8"));
const WINDOWS = parseWindows(readFileSync(join(DIR, "backtest-windows.csv"), "utf8"));

describe("proof.json and moves.json are the CSVs, cut", () => {
  it("proof.json is what backtest:charts builds", () => {
    const built = buildProofData(QUOTES, WINDOWS, { asOf: BACKTEST.asOf, dataThrough: BACKTEST.dataThrough ?? null, model: BACKTEST.model.version });
    expect(JSON.parse(JSON.stringify(built))).toEqual(PROOF);
  });

  it("moves.json is what backtest:charts builds", () => {
    expect(JSON.parse(JSON.stringify(buildMoves(QUOTES, WINDOWS, BACKTEST.asOf)))).toEqual(moves);
  });

  it("is cut from the same run as backtest.json", () => {
    expect(PROOF.asOf).toBe(BACKTEST.asOf);
    expect(PROOF.model).toBe(BACKTEST.model.version);
  });
});

describe("per-release totals add up to backtest.json's", () => {
  for (const src of ["reference", "phoenix"] as const) {
    it(`${src}: headline kinds`, () => {
      const xs = releasesIn("core", src);
      const all = BACKTEST.series[src].event.all;
      expect(xs.length).toBe(BACKTEST.series[src].releases);
      expect(xs.reduce((a, r) => a + r.n, 0)).toBe(all.n);
      expect(xs.reduce((a, r) => a + r.hits, 0)).toBe(all.hits);
      expect(xs.reduce((a, r) => a + r.expected, 0)).toBeCloseTo(all.expectedHits, 4);
      // Brier from the per-release squared errors.
      expect(releaseStats(xs).brier!).toBeCloseTo(all.brier!, 7);
    });
    it(`${src}: second tier`, () => {
      const xs = releasesIn("all", src).filter((r) => tierOf(r.kind) === "second");
      const all = BACKTEST.secondTier![src].event.all;
      expect(xs.reduce((a, r) => a + r.n, 0)).toBe(all.n);
      expect(xs.reduce((a, r) => a + r.hits, 0)).toBe(all.hits);
    });
  }

  it("releases are in time order, each once", () => {
    const xs = PROOF.releases.reference;
    expect(new Set(xs.map((r) => r.id)).size).toBe(xs.length);
    for (let i = 1; i < xs.length; i++) expect(xs[i]!.at >= xs[i - 1]!.at).toBe(true);
    const known = new Set(RELEASES.map((r) => r.id));
    for (const r of xs) expect(known.has(r.id)).toBe(true);
  });
});

describe("BTC, ETH and SOL at every release", () => {
  for (const sym of PROOF_MARKETS) {
    it(`${sym}: paths are the windows file's, quotes the quotes file's`, () => {
      const ws = PROOF.windows[sym]!;
      const rows = WINDOWS.filter((w) => w.source === "reference" && w.symbol === sym && !w.quiet && w.used);
      expect(ws.length).toBe(rows.length);
      for (const w of ws.slice(0, 40)) {
        const row = rows.find((x) => x.release.id === w.release)!;
        expect([w.open, w.low, w.high, w.close]).toEqual([row.path!.open, row.path!.low, row.path!.high, row.path!.close]);
        const q = QUOTES.find((x) => x.source === "reference" && x.window === "event" && x.symbol === sym && x.release === w.release && x.leverage === PROOF_LEVERAGE && x.side === "long")!;
        expect(w.long).toEqual({ p: q.p, hit: q.hit });
        // A touch means the path reached the level.
        expect(w.long!.hit).toBe(w.low <= w.open * (1 - q.distance));
      }
    });
    it(`${sym}: the ladder's distances do not change between releases`, () => {
      const lev = PROOF.ladder[sym]!.find((l) => l.leverage === PROOF_LEVERAGE)!;
      const ds = new Set(QUOTES.filter((q) => q.source === "reference" && q.symbol === sym && q.leverage === PROOF_LEVERAGE && q.side === "long").map((q) => q.distance));
      expect([...ds]).toEqual([lev.long]);
    });
  }
});

describe("market × release type cells", () => {
  it("recount from the quotes", () => {
    for (const sym of PROOF.matrix.symbols.slice(0, 5)) {
      for (const [kind, c] of Object.entries(PROOF.matrix.cells[sym]!)) {
        const xs = QUOTES.filter((q) => q.source === "reference" && q.window === "event" && q.symbol === sym && q.kind === kind);
        expect(c.n).toBe(xs.length);
        expect(c.hits).toBe(xs.filter((q) => q.hit).length);
        expect(c.expected).toBeCloseTo(xs.reduce((a, q) => a + q.p, 0), 4);
        expect(c.releases).toBe(new Set(xs.map((q) => q.release)).size);
      }
    }
  });
});

describe("moves", () => {
  it("every window is in exactly one bin per side", () => {
    for (const m of Object.values(moves.markets))
      for (const k of Object.values(m.kinds)) {
        expect(k.down.reduce((a: number, b: number) => a + b, 0)).toBe(k.windows);
        expect(k.up.reduce((a: number, b: number) => a + b, 0)).toBe(k.windows);
        expect(k.median).toBeLessThanOrEqual(k.max);
      }
  });
  it("level touches recount from the quotes", () => {
    const sol = moves.markets.SOL!.kinds.cpi!;
    for (const l of sol.levels) {
      const xs = QUOTES.filter((q) => q.source === "reference" && q.window === "event" && q.symbol === "SOL" && q.kind === "cpi" && q.leverage === l.leverage && q.side === "long");
      expect(l.long.n).toBe(xs.length);
      expect(l.long.hits).toBe(xs.filter((q) => q.hit).length);
    }
  });
  it("markets without a Binance pair use Phoenix's mark", () => {
    expect(moves.markets.GOLD?.source).toBe("phoenix");
    expect(moves.markets.SOL?.source).toBe("reference");
  });
});

describe("calculations", () => {
  const rel = (id: string, hits: number, expected: number, n = 10): ProofRelease => ({ id, kind: "cpi", at: `2024-01-${id.padStart(2, "0")}T13:30:00.000Z`, markets: 1, n, hits, expected, sse: 0.1 });

  it("binOf puts each move in its bin, the last open-ended", () => {
    expect(binOf(0)).toBe(0);
    expect(binOf(0.0024)).toBe(0);
    expect(binOf(0.0025)).toBe(1);
    expect(binOf(0.049)).toBe(8);
    expect(binOf(0.5)).toBe(MOVE_EDGES.length - 1);
  });

  it("median", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBe(0);
  });

  it("runningRecord accumulates", () => {
    const r = runningRecord([rel("1", 2, 1.5), rel("2", 0, 0.5), rel("3", 3, 1)]);
    expect(r.map((p) => p.cumHits)).toEqual([2, 2, 5]);
    expect(r.at(-1)!.cumExpected).toBeCloseTo(3);
    expect(r.at(-1)!.cumN).toBe(30);
  });

  it("releaseStats counts runs, the worst and the calmest", () => {
    const s = releaseStats([rel("1", 2, 1), rel("2", 3, 1), rel("3", 0, 0.4), rel("4", 5, 1), rel("5", 0, 2)]);
    expect(s.over).toBe(3);
    expect(s.longestOver).toBe(2);
    expect(s.longestUnder).toBe(1);
    expect(s.withTouch).toBe(3);
    expect(s.worst!.id).toBe("4");
    expect(s.calmest!.id).toBe("5");
    expect(s.medianHits).toBe(2);
    expect(s.brier).toBeCloseTo(0.5 / 50);
  });

  it("calibrationError weights each bucket's gap by its quotes", () => {
    const b = (lo: number, n: number, meanP: number, hitRate: number) => ({ lo, hi: lo + 0.1, n, hits: Math.round(n * hitRate), meanP, hitRate, ci: null, clusters: 1 });
    const e = calibrationError([b(0, 90, 0.01, 0.01), b(0.1, 10, 0.15, 0.35)])!;
    expect(e.ece).toBeCloseTo((10 * 0.2) / 100);
    expect(e.worst!.lo).toBe(0.1);
    expect(calibrationError([b(0, 90, 0.01, 0.01), b(0.1, 10, 0.15, 0.35)], 0.05)!.ece).toBeCloseTo(0.2);
    expect(calibrationError([])).toBeNull();
  });

  it("heatStep: signed, full only beyond noise, flat with under one expected", () => {
    expect(heatStep({ hits: 10, expected: 2, ratioCi: [2, 9] })).toBe(3);
    expect(heatStep({ hits: 10, expected: 2, ratioCi: [0.8, 9] })).toBe(1);
    expect(heatStep({ hits: 2, expected: 4, ratioCi: [0.1, 0.9] })).toBe(-2);
    expect(heatStep({ hits: 1, expected: 4, ratioCi: [0.1, 0.6] })).toBe(-3);
    expect(heatStep({ hits: 4, expected: 4, ratioCi: [0.5, 2] })).toBe(0);
    expect(heatStep({ hits: 3, expected: 0.5, ratioCi: [1.5, 9] })).toBe(0);
  });

  it("missesOf ranks windows by touches beyond the quotes, and untouched ones by what was feared", () => {
    const at = Date.UTC(2024, 0, 10, 13, 30);
    const win = (release: string, symbol: string, low: number, high: number) => ({ source: "reference", release: { id: release, kind: "cpi" as const, at }, symbol, quiet: false, start: at - 30 * 60_000, offsetDays: 0, path: { open: 100, low, high, close: 100, coverage: 1, spike: null, flat: 0 }, vol: 0.5, volSource: "realized" as const, rv7: null, rv30: null, ewma: null, jumpSd: 0, used: true });
    const q = (release: string, symbol: string, leverage: number, side: "long" | "short", p: number, hit: boolean): QuoteRow => ({ source: "reference", release, kind: "cpi", symbol, window: "event", leverage, side, distance: 1 / leverage, p, pNoJump: p, hit, vol: 0.5, jumpSd: 0 });
    const m = missesOf(
      [q("a", "X", 10, "long", 0.01, true), q("a", "X", 20, "long", 0.05, true), q("b", "Y", 20, "long", 0.4, false), q("b", "Y", 10, "long", 0.1, false), q("c", "Z", 20, "short", 0.2, false)],
      [win("a", "X", 90, 101), win("b", "Y", 99, 101), win("c", "Z", 99.5, 100.5)],
    );
    expect(m.under[0]!.symbol).toBe("X");
    expect(m.under[0]!.surprise).toEqual({ leverage: 10, side: "long", p: 0.01 });
    expect(m.under[0]!.down).toBeCloseTo(0.1);
    expect(m.over.map((x) => x.symbol)).toEqual(["Y", "Z"]);
    expect(m.over[0]!.feared).toEqual({ leverage: 20, side: "long", p: 0.4, hit: false });
  });

  it("the metric panel reads backtest.json", () => {
    const g = metricGroups();
    const hits = g.find((x) => x.key === "outcome")!.rows.find((r) => r.key === "hits")!;
    expect(hits.values.reference!.v).toBe(BACKTEST.series.reference.event.all.hits);
    expect(hits.values.phoenix!.v).toBe(BACKTEST.series.phoenix.event.all.hits);
  });
});
