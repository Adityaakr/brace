/**
 * The accuracy page's numbers are the committed data's numbers:
 *  1. every score in docs/calibration/backtest.json is recounted from
 *     backtest-quotes.csv (the quotes exactly as scored);
 *  2. the quotes are the model's: a sample of the committed windows is
 *     re-quoted with the model in this tree and must match the CSV;
 *  3. every figure the page shows (calibrationView) equals the JSON.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ASSET_CLASS, BTC_VOL, SOL_VOL, classifySymbol } from "@/config/models";
import snapshot from "@/lib/phoenix/markets-snapshot.json";
import { BUCKET_EDGES } from "@/lib/receipts/calibration";
import { BACKTEST, BACKTEST_KINDS, BACKTEST_SAMPLES, BACKTEST_SOURCES, SECOND_TIER, ratio, type BacktestSeries } from "./dataset";
import { parseQuotes, RELIABILITY_EDGES, roundP, type QuoteRow } from "./quotes";
import { ENGINE_KIND, periodOf, RELEASES } from "./releases";
import { leaveOneOutRates, quoteLadder, summarize } from "./replay";
import { calibrationView, unscoredMarkets } from "./view";
import { parseWindows } from "./windows";

const DIR = join(process.cwd(), "docs/calibration");
const QUOTES = parseQuotes(readFileSync(join(DIR, "backtest-quotes.csv"), "utf8"));
const AT = new Map(RELEASES.map((r) => [r.id, r.at]));
const TIERS = [
  ["series", BACKTEST_KINDS],
  ["secondTier", SECOND_TIER],
] as const;

const close = (a: number | null | undefined, b: number | null | undefined, digits = 9) => {
  if (a === null || a === undefined || b === null || b === undefined) return expect(a ?? null).toBe(b ?? null);
  return expect(a).toBeCloseTo(b, digits);
};
const sumP = (xs: QuoteRow[]) => xs.reduce((a, r) => a + r.p, 0);
const hits = (xs: QuoteRow[]) => xs.filter((r) => r.hit).length;
const brier = (xs: QuoteRow[]) => (xs.length ? xs.reduce((a, r) => a + (r.p - (r.hit ? 1 : 0)) ** 2, 0) / xs.length : null);
const clusters = (xs: QuoteRow[]) => new Set(xs.map((r) => r.release)).size;

function slices(): { name: string; s: BacktestSeries; ev: QuoteRow[]; qu: QuoteRow[] }[] {
  return TIERS.flatMap(([key, kinds]) =>
    BACKTEST_SOURCES.flatMap((src) => {
      const s = BACKTEST[key]?.[src];
      if (!s) return [];
      const mine = QUOTES.filter((r) => r.source === src && (kinds as readonly string[]).includes(r.kind));
      return [{ name: `${key}.${src}`, s, ev: mine.filter((r) => r.window === "event"), qu: mine.filter((r) => r.window === "quiet") }];
    }),
  );
}

describe("backtest.json is the quotes file, recounted", () => {
  it("has quotes for both sources and both tiers", () => {
    expect(slices().map((x) => x.name)).toEqual(["series.reference", "series.phoenix", "secondTier.reference", "secondTier.phoenix"]);
    expect(BACKTEST.run?.quotes).toBe(QUOTES.length);
    expect(BACKTEST.releasesScored).toBe(new Set(QUOTES.filter((r) => r.window === "event").map((r) => r.release)).size);
  });

  for (const { name, s, ev, qu } of slices()) {
    describe(name, () => {
      it("totals, Brier and log loss", () => {
        for (const [xs, sum] of [
          [ev, s.event.all],
          [qu, s.quiet.all],
          [ev.filter((r) => r.p >= 0.01), s.event.informative],
        ] as const) {
          expect(sum.n).toBe(xs.length);
          expect(sum.hits).toBe(hits(xs));
          expect(sum.clusters).toBe(clusters(xs));
          close(sum.expectedHits, sumP(xs), 6);
          close(sum.brier, brier(xs), 12);
        }
        const re = summarize(
          ev.map((r) => ({ p: r.p, hit: r.hit, cluster: r.release })),
          { reps: 0 },
        );
        close(s.event.all.logLoss, re.logLoss, 12);
        expect(s.releases).toBe(clusters(ev));
        expect(new Set(s.symbols)).toEqual(new Set(ev.map((r) => r.symbol)));
      });

      it("reliability buckets, coarse and fine", () => {
        for (const [edges, buckets] of [
          [BUCKET_EDGES, s.event.all.buckets],
          [RELIABILITY_EDGES, s.reliability!],
        ] as const) {
          const re = summarize(
            ev.map((r) => ({ p: r.p, hit: r.hit, cluster: r.release })),
            { reps: 0, edges },
          ).buckets.filter((b) => b.n > 0);
          expect(buckets.map((b) => [b.lo, b.n, b.hits])).toEqual(re.map((b) => [b.lo, b.n, b.hits]));
          buckets.forEach((b, i) => close(b.meanP, re[i]!.meanP, 12));
        }
      });

      it("by kind, market, leverage, year and sample", () => {
        for (const [k, x] of Object.entries(s.byKind)) {
          const xs = ev.filter((r) => r.kind === k);
          expect([x!.n, x!.hits, x!.clusters]).toEqual([xs.length, hits(xs), clusters(xs)]);
          close(x!.expectedHits, sumP(xs), 6);
        }
        for (const [sym, x] of Object.entries(s.bySymbol)) {
          const xs = ev.filter((r) => r.symbol === sym);
          expect([x.n, x.hits, x.clusters]).toEqual([xs.length, hits(xs), clusters(xs)]);
          close(x.expectedHits, sumP(xs), 6);
          const inf = xs.filter((r) => r.p >= 0.01);
          expect([x.informative!.n, x.informative!.hits]).toEqual([inf.length, hits(inf)]);
        }
        for (const l of s.byLeverage) {
          const xs = ev.filter((r) => r.leverage === l.leverage);
          expect([l.n, l.hits]).toEqual([xs.length, hits(xs)]);
          close(l.meanP, sumP(xs) / xs.length, 12);
        }
        expect(s.byLeverage.reduce((a, l) => a + l.n, 0)).toBe(ev.length);
        for (const [y, x] of Object.entries(s.byYear!)) {
          const xs = ev.filter((r) => new Date(AT.get(r.release)!).getUTCFullYear() === Number(y));
          expect([x.event.n, x.event.hits]).toEqual([xs.length, hits(xs)]);
        }
        for (const k of BACKTEST_SAMPLES) {
          const xs = ev.filter((r) => periodOf(AT.get(r.release)!) === k);
          const qs = qu.filter((r) => periodOf(AT.get(r.release)!) === k);
          expect([s.bySample![k].event.n, s.bySample![k].event.hits, s.bySample![k].quiet.n]).toEqual([xs.length, hits(xs), qs.length]);
          close(s.bySample![k].event.expectedHits, sumP(xs), 6);
        }
      });

      it("baselines, leave one release out", () => {
        const b = s.baselines!;
        const clim = leaveOneOutRates(ev.map((r) => ({ cluster: r.release, hit: r.hit, key: "all" })));
        const lev = leaveOneOutRates(ev.map((r) => ({ cluster: r.release, hit: r.hit, key: `${r.symbol}:${r.leverage}` })));
        const br = (f: (i: number) => number) => ev.reduce((a, r, i) => a + (f(i) - (r.hit ? 1 : 0)) ** 2, 0) / ev.length;
        close(b.climatology.baseline.brier, br((i) => clim[i] ?? 0), 12);
        close(b.leverage.baseline.brier, br((i) => lev[i] ?? clim[i] ?? 0), 12);
        close(b.noJump.baseline.brier, br((i) => ev[i]!.pNoJump), 12);
        for (const c of [b.climatology, b.leverage, b.noJump]) {
          expect(c.n).toBe(ev.length);
          close(c.model.brier, brier(ev), 12);
          expect(c.brierDiffCi![0]).toBeLessThanOrEqual(c.model.brier - c.baseline.brier + 1e-12);
          expect(c.brierDiffCi![1]).toBeGreaterThanOrEqual(c.model.brier - c.baseline.brier - 1e-12);
        }
      });
    });
  }

  it("the latest releases are rows of the quotes file", () => {
    for (const r of BACKTEST.recent ?? []) {
      for (const m of r.markets) {
        const q = (lev: number, side: string) => QUOTES.find((x) => x.source === m.source && x.release === r.id && x.symbol === m.symbol && x.window === "event" && x.leverage === lev && x.side === side)!;
        expect([q(m.top.leverage, "long").p, q(m.top.leverage, "long").hit, q(m.top.leverage, "short").hit]).toEqual([m.top.long.p, m.top.long.hit, m.top.short.hit]);
        if (m.at20) expect([q(20, "long").p, q(20, "short").p, q(20, "long").hit]).toEqual([m.at20.long.p, m.at20.short.p, m.at20.long.hit]);
        expect(m.data).toMatch(/^https:\/\/(data-api\.binance\.vision|perp-api\.phoenix\.trade)\//);
      }
    }
  });
});

describe("the quotes are this model's quotes of the committed windows", () => {
  const MAX_LEV: Record<string, number> = Object.fromEntries(
    (snapshot as { markets: { symbol: string; leverageTiers: { maxLeverage: number }[] }[] }).markets.map((m) => [m.symbol, m.leverageTiers[0]?.maxLeverage ?? 0]),
  );
  const windows = parseWindows(readFileSync(join(DIR, "backtest-windows.csv"), "utf8")).filter((w) => w.used);
  const byKey = new Map<string, QuoteRow[]>();
  for (const q of QUOTES) {
    const k = `${q.source}|${q.release}|${q.symbol}|${q.window}`;
    const list = byKey.get(k) ?? [];
    list.push(q);
    byKey.set(k, list);
  }

  it("every used window has its ladder in the quotes file, and no other window does", () => {
    expect(byKey.size).toBe(windows.length);
    for (const w of windows) expect(byKey.has(`${w.source}|${w.release.id}|${w.symbol}|${w.quiet ? "quiet" : "event"}`)).toBe(true);
  });

  it("re-quotes a spread of 60 windows exactly, and rechecks their touches", () => {
    const step = Math.max(1, Math.floor(windows.length / 60));
    for (let i = 0; i < windows.length; i += step) {
      const w = windows[i]!;
      const annualVol = w.symbol === "SOL" || w.symbol === "BTC" ? undefined : w.vol!;
      const ladder = quoteLadder({ symbol: w.symbol, maxLeverage: MAX_LEV[w.symbol] ?? 10, kind: ENGINE_KIND[w.release.kind], releaseAt: w.release.at, mark: w.path!.open, ...(annualVol === undefined ? {} : { annualVol }) });
      const rows = byKey.get(`${w.source}|${w.release.id}|${w.symbol}|${w.quiet ? "quiet" : "event"}`)!;
      expect(rows.length).toBe(ladder.length);
      for (const q of ladder) {
        const r = rows.find((x) => x.leverage === q.leverage && x.side === q.side)!;
        expect(r.p).toBe(roundP(w.quiet ? q.quiet : q.withEvent));
        expect(r.pNoJump).toBe(roundP(q.quiet));
        const d = +q.distance.toFixed(5);
        expect(r.distance).toBe(d);
        expect(r.hit).toBe(q.side === "long" ? w.path!.low <= w.path!.open * (1 - d) : w.path!.high >= w.path!.open * (1 + d));
        expect(r.vol).toBe(annualVol ?? (w.symbol === "SOL" ? SOL_VOL : BTC_VOL));
      }
      expect(classifySymbol(w.symbol, ASSET_CLASS[w.symbol])).toBeTruthy();
    }
  });
});

describe("the page shows the committed numbers", () => {
  const v = calibrationView();

  it("totals", () => {
    const all = TIERS.flatMap(([key]) => BACKTEST_SOURCES.map((src) => BACKTEST[key]?.[src]).filter((x): x is BacktestSeries => !!x));
    expect(v.totals.eventQuotes).toBe(QUOTES.filter((r) => r.window === "event").length);
    expect(v.totals.quietQuotes).toBe(QUOTES.filter((r) => r.window === "quiet").length);
    expect(v.totals.hits).toBe(hits(QUOTES.filter((r) => r.window === "event")));
    expect(v.totals.markets).toBe(new Set(QUOTES.map((r) => r.symbol)).size);
    expect(v.totals.releases).toBe(BACKTEST.releasesScored);
    expect(v.totals.eventWindows).toBe(all.reduce((a, s) => a + s.windows.event, 0));
    expect(v.totals.model).toBe(BACKTEST.model.version);
  });

  it("headline, kinds, samples, markets and leverage rows", () => {
    for (const h of v.headline) {
      const s = BACKTEST.series[h.source];
      expect([h.n, h.hits, h.releases, h.markets]).toEqual([s.event.all.n, s.event.all.hits, s.releases, s.symbols.length]);
      close(h.ratio, ratio(s.event.all), 12);
      expect(h.ratioCi).toEqual(s.event.all.ratioCi);
    }
    for (const k of v.kinds) {
      const x = (k.tier === "core" ? BACKTEST.series : BACKTEST.secondTier!)[k.source].byKind[k.kind]!;
      expect([k.n, k.hits, k.releases]).toEqual([x.n, x.hits, x.clusters]);
      close(k.expected, x.expectedHits, 12);
      expect(k.ratioCi).toEqual(x.ratioCi);
    }
    expect(v.samples.reduce((a, r) => a + r.n, 0)).toBe(BACKTEST_SOURCES.reduce((a, src) => a + BACKTEST.series[src].event.all.n, 0));
    expect(v.markets.length).toBe(BACKTEST_SOURCES.reduce((a, src) => a + Object.keys(BACKTEST.series[src].bySymbol).length, 0));
    for (const m of v.markets) expect(m.n).toBe(BACKTEST.series[m.source].bySymbol[m.symbol]!.n);
    for (const l of v.leverage) expect(l.n).toBe(BACKTEST.series[l.source].byLeverage.find((x) => x.leverage === l.leverage)!.n);
    expect(v.reliability.map((r) => r.points)).toEqual(BACKTEST_SOURCES.map((src) => BACKTEST.series[src].reliability));
  });

  it("names its weak spots with numbers from the data, and its gaps", () => {
    expect(v.weak.length).toBeGreaterThan(0);
    for (const w of v.weak) expect(w.body).toMatch(/\d/);
    expect(v.gaps.map((g) => g.key)).toEqual(["unlocks", "earnings", "funding", "markets"]);
    // Every Phoenix market is either scored or counted in the gap.
    const u = unscoredMarkets();
    expect(u.total).toBe((snapshot as { markets: unknown[] }).markets.length);
    expect(Object.values(u.by).reduce((a, x) => a + x.length, 0)).toBe(u.total - u.scored);
    expect(v.gaps.at(-1)!.title).toBe(`${u.total - u.scored} of Phoenix's ${u.total} markets`);
  });
});
