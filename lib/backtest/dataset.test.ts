import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MODEL_VERSION } from "@/config/models";
import { BACKTEST, BACKTEST_KINDS, BACKTEST_PERIODS, BACKTEST_SOURCES, SECOND_TIER, backtestSeries, headline, ratio, spanLabel } from "./dataset";
import { RELEASES } from "./releases";
import { parseWindows } from "./windows";

describe("backtest", () => {
  const series = backtestSeries();

  it("carries both price sources, the longer history first", () => {
    expect(series.map((x) => x.source)).toEqual(["reference", "phoenix"]);
    const ref = BACKTEST.series.reference;
    // Every CPI, jobs and Fed release since January 2023, on dozens of markets.
    expect(ref.releases).toBe(RELEASES.filter((r) => (BACKTEST_KINDS as readonly string[]).includes(r.kind)).length);
    expect(ref.symbols.length).toBeGreaterThanOrEqual(35);
    expect(ref.event.all.n).toBeGreaterThan(30_000);
    expect(ref.span && Date.parse(ref.span.to) - Date.parse(ref.span.from)).toBeGreaterThan(3.5 * 365 * 86_400_000);
    // The second tier (PCE, GDP, PPI) is scored apart, on the same sources.
    expect(BACKTEST.secondTier?.reference.releases).toBe(RELEASES.filter((r) => (SECOND_TIER as readonly string[]).includes(r.kind)).length);
    expect(BACKTEST.releasesScored).toBe(RELEASES.length);
  });

  it("adds up: buckets, kinds and leverages each partition the same quotes", () => {
    for (const { s } of series) {
      const e = s.event.all;
      expect(e.buckets.reduce((a, b) => a + b.n, 0)).toBe(e.n);
      expect(e.buckets.reduce((a, b) => a + b.hits, 0)).toBe(e.hits);
      expect(BACKTEST_KINDS.reduce((a, k) => a + s.byKind[k]!.n, 0)).toBe(e.n);
      expect(s.byLeverage.reduce((a, r) => a + r.n, 0)).toBe(e.n);
      expect(BACKTEST_KINDS.reduce((a, k) => a + (s.byKindReleases[k] ?? 0), 0)).toBe(s.releases);
      // Informative quotes are a subset; quiet windows are a separate control, never part of the event score.
      expect(s.event.informative.n).toBeLessThanOrEqual(e.n);
      expect(s.windows.quiet).toBeGreaterThan(0);
    }
  });

  it("puts every interval around its estimate", () => {
    for (const { s } of series) {
      const e = s.event.all;
      expect(e.brierCi![0]).toBeLessThanOrEqual(e.brier!);
      expect(e.brierCi![1]).toBeGreaterThanOrEqual(e.brier!);
      for (const b of e.buckets) {
        expect(b.ci![0]).toBeLessThanOrEqual(b.hitRate + 1e-12);
        expect(b.ci![1]).toBeGreaterThanOrEqual(b.hitRate - 1e-12);
        expect(b.meanP).toBeGreaterThanOrEqual(b.lo);
        expect(b.meanP).toBeLessThanOrEqual(b.hi);
      }
    }
  });

  it("headlines sample sizes with the score", () => {
    const h = headline(BACKTEST.series.reference);
    expect(h.quotes).toBe(BACKTEST.series.reference.event.all.n);
    expect(h.releases).toBe(BACKTEST.series.reference.releases);
    expect(h.markets).toBe(BACKTEST.series.reference.symbols.length);
    expect(h.informative.ratio).toBeCloseTo(h.informative.hits / h.informative.expected, 10);
  });

  it("formats spans and ratios", () => {
    expect(spanLabel({ from: "2024-12-06T13:30:00.000Z", to: "2026-11-10T13:30:00.000Z" })).toBe("Dec 2024 – Nov 2026");
    expect(spanLabel(null)).toBe("");
    expect(ratio({ hits: 6, expectedHits: 4 })).toBe(1.5);
    expect(ratio({ hits: 0, expectedHits: 0 })).toBeNull();
  });

  it("was scored with the model in this tree, and splits every series at 2026", () => {
    expect(BACKTEST.model.version).toBe(MODEL_VERSION);
    for (const { s } of backtestSeries()) {
      const p = BACKTEST_PERIODS.map((k) => s.byPeriod[k]);
      expect(p.reduce((a, x) => a + x.event.n, 0)).toBe(s.event.all.n);
      expect(p.reduce((a, x) => a + x.quiet.n, 0)).toBe(s.quiet.all.n);
    }
  });
  it("matches the committed window dataset it was scored from", () => {
    const windows = parseWindows(readFileSync(join(process.cwd(), "docs/calibration/backtest-windows.csv"), "utf8"));
    for (const src of BACKTEST_SOURCES) {
      // The headline series holds the CPI, jobs and Fed windows; the second tier the rest.
      const used = windows.filter((w) => w.source === src && w.used && (BACKTEST_KINDS as readonly string[]).includes(w.release.kind));
      expect(used.filter((w) => !w.quiet).length).toBe(BACKTEST.series[src].windows.event);
      expect(used.filter((w) => w.quiet).length).toBe(BACKTEST.series[src].windows.quiet);
      expect(new Set(used.filter((w) => !w.quiet).map((w) => w.release.id)).size).toBe(BACKTEST.series[src].releases);
      // Every used window has a full path, inside its own range.
      for (const w of used) expect(w.path!.low <= w.path!.open && w.path!.open <= w.path!.high && w.path!.coverage >= 0.9).toBe(true);
    }
  });
});
