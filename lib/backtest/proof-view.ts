/**
 * What /proof draws from the backtest, as plain numbers: the running record
 * release by release, the release statistics, the calibration error and the
 * metric panel. Every figure comes from docs/calibration/proof.json (cut from
 * the quotes CSV by `pnpm backtest:charts`) or backtest.json; nothing is
 * fetched, nothing is rounded here (the page formats).
 * lib/backtest/proof.test.ts checks them against the CSVs.
 */
import data from "@/docs/calibration/proof.json";
import { BACKTEST, ratio, type Backtest, type BacktestBucket, type BacktestSource, type Ci } from "./dataset";
import { tierOf, type ChartSource, type ProofData, type ProofRelease } from "./proof";
import type { BacktestKind } from "./releases";

export const PROOF = data as unknown as ProofData;

/** Which releases a chart covers: the headline kinds (what the live receipts score) or all six. */
export type Scope = "core" | "all";
export const SCOPE_LABEL: Record<Scope, string> = { core: "CPI, jobs and Fed", all: "All six release types" };

export function releasesIn(scope: Scope, source: ChartSource = "reference", d: ProofData = PROOF): ProofRelease[] {
  const xs = d.releases[source];
  return scope === "all" ? xs : xs.filter((r) => tierOf(r.kind) === "core");
}

export interface RecordPoint {
  id: string;
  kind: BacktestKind;
  at: number;
  n: number;
  hits: number;
  expected: number;
  /** Running totals through this release. */
  cumHits: number;
  cumExpected: number;
  cumN: number;
}

/** Touched and expected, release by release and running. */
export function runningRecord(releases: readonly ProofRelease[]): RecordPoint[] {
  let cumHits = 0;
  let cumExpected = 0;
  let cumN = 0;
  return releases.map((r) => {
    cumHits += r.hits;
    cumExpected += r.expected;
    cumN += r.n;
    return { id: r.id, kind: r.kind, at: Date.parse(r.at), n: r.n, hits: r.hits, expected: r.expected, cumHits, cumExpected, cumN };
  });
}

export interface ReleaseStats {
  releases: number;
  quotes: number;
  /** Releases where at least one level was touched. */
  withTouch: number;
  /** Releases that touched more levels than the model expected. */
  over: number;
  /** Longest run of consecutive releases that touched more than expected, and fewer. */
  longestOver: number;
  longestUnder: number;
  /** The release that touched most beyond its quotes, and the one furthest the other way. */
  worst: ProofRelease | null;
  calmest: ProofRelease | null;
  /** Median touched and expected per release. */
  medianHits: number;
  medianExpected: number;
  /** Brier over every quote (Σ squared error ÷ n). */
  brier: number | null;
}

const medianOf = (xs: readonly number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** The "trade statistics" of the backtest: each release is one trade, its touches against its quotes. */
export function releaseStats(releases: readonly ProofRelease[]): ReleaseStats {
  let longestOver = 0;
  let longestUnder = 0;
  let runOver = 0;
  let runUnder = 0;
  let worst: ProofRelease | null = null;
  let calmest: ProofRelease | null = null;
  let sse = 0;
  let n = 0;
  for (const r of releases) {
    const ex = r.hits - r.expected;
    if (ex > 0) {
      runOver++;
      runUnder = 0;
    } else {
      runUnder++;
      runOver = 0;
    }
    longestOver = Math.max(longestOver, runOver);
    longestUnder = Math.max(longestUnder, runUnder);
    if (!worst || ex > worst.hits - worst.expected) worst = r;
    if (!calmest || ex < calmest.hits - calmest.expected) calmest = r;
    sse += r.sse;
    n += r.n;
  }
  return {
    releases: releases.length,
    quotes: n,
    withTouch: releases.filter((r) => r.hits > 0).length,
    over: releases.filter((r) => r.hits > r.expected).length,
    longestOver,
    longestUnder,
    worst,
    calmest,
    medianHits: medianOf(releases.map((r) => r.hits)),
    medianExpected: medianOf(releases.map((r) => r.expected)),
    brier: n ? sse / n : null,
  };
}

/**
 * Expected calibration error: the gap between the mean quote and the share
 * touched in each bucket, weighted by the bucket's quotes. `from` keeps only
 * buckets starting at or above it (the easy sub-1% quotes dominate the whole).
 */
export function calibrationError(buckets: readonly BacktestBucket[], from = 0): { ece: number; n: number; worst: BacktestBucket | null } | null {
  const xs = buckets.filter((b) => b.n > 0 && b.lo >= from);
  const n = xs.reduce((a, b) => a + b.n, 0);
  if (!n) return null;
  let worst: BacktestBucket | null = null;
  let sum = 0;
  for (const b of xs) {
    const gap = Math.abs(b.hitRate - b.meanP);
    sum += b.n * gap;
    if (!worst || gap > Math.abs(worst.hitRate - worst.meanP)) worst = b;
  }
  return { ece: sum / n, n, worst };
}

/** One row of the metric panel: a label, a value per source, and what it means. */
export interface Metric {
  key: string;
  label: string;
  values: Partial<Record<BacktestSource, { v: number | null; ci?: Ci | null; text?: string }>>;
  kind: "int" | "dec1" | "ratio" | "prob" | "brier" | "loss" | "diff" | "text" | "skill";
  note?: string;
}

export interface MetricGroup {
  key: string;
  title: string;
  rows: Metric[];
}

/** The metric panel: sample, outcome, scoring and robustness, per price source (headline kinds). */
export function metricGroups(b: Backtest = BACKTEST): MetricGroup[] {
  const srcs = (["reference", "phoenix"] as const).filter((s) => (b.series[s]?.event.all.n ?? 0) > 0);
  const each = (f: (src: BacktestSource) => { v: number | null; ci?: Ci | null; text?: string } | null): Metric["values"] =>
    Object.fromEntries(srcs.flatMap((s) => {
      const x = f(s);
      return x ? [[s, x]] : [];
    }));
  const S = (src: BacktestSource) => b.series[src];
  const span = (src: BacktestSource) => {
    const sp = S(src).span;
    if (!sp) return "";
    const f = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
    return `${f(sp.from)} – ${f(sp.to)}`;
  };
  const base = (src: BacktestSource, k: "climatology" | "leverage" | "noJump") => {
    const c = S(src).baselines?.[k];
    return c ? { v: c.model.brier - c.baseline.brier, ci: c.brierDiffCi } : null;
  };
  const kindRatio = (k: BacktestKind) => (src: BacktestSource) => {
    const x = S(src).byKind[k];
    return x && x.n ? { v: ratio(x), ci: x.ratioCi } : null;
  };
  const sample = (k: "pre-fit" | "jump-fit") => (src: BacktestSource) => {
    const x = S(src).bySample?.[k]?.event;
    return x && x.n ? { v: ratio(x), ci: x.ratioCi } : null;
  };
  return [
    {
      key: "sample",
      title: "Sample",
      rows: [
        { key: "span", label: "Period", kind: "text", values: each((s) => ({ v: null, text: span(s) })) },
        { key: "releases", label: "Releases scored", kind: "int", values: each((s) => ({ v: S(s).releases })) },
        { key: "markets", label: "Markets", kind: "int", values: each((s) => ({ v: S(s).symbols.length })) },
        { key: "windows", label: "Release windows", kind: "int", values: each((s) => ({ v: S(s).windows.event })), note: "One market, one release, 90 minutes" },
        { key: "quotes", label: "Quotes", kind: "int", values: each((s) => ({ v: S(s).event.all.n })), note: "Longs and shorts, 2x to each max" },
        { key: "quiet", label: "Quiet-control quotes", kind: "int", values: each((s) => ({ v: S(s).quiet.all.n })), note: "Same clock, a weekday with no release" },
      ],
    },
    {
      key: "outcome",
      title: "Outcome",
      rows: [
        { key: "hits", label: "Levels touched", kind: "int", values: each((s) => ({ v: S(s).event.all.hits })) },
        { key: "expected", label: "Touches expected", kind: "dec1", values: each((s) => ({ v: S(s).event.all.expectedHits })), note: "The sum of the quotes" },
        { key: "ratio", label: "Touched ÷ expected", kind: "ratio", values: each((s) => ({ v: ratio(S(s).event.all), ci: S(s).event.all.ratioCi })), note: "1.00× is calibrated; above it, understated" },
        { key: "rate", label: "Share touched", kind: "prob", values: each((s) => ({ v: S(s).event.all.baseRate })) },
        { key: "mean", label: "Mean quote", kind: "prob", values: each((s) => ({ v: S(s).event.all.meanForecast })) },
        { key: "quietRatio", label: "Quiet hours, touched ÷ expected", kind: "ratio", values: each((s) => ({ v: ratio(S(s).quiet.all), ci: S(s).quiet.all.ratioCi })) },
      ],
    },
    {
      key: "scoring",
      title: "Scoring",
      rows: [
        { key: "brier", label: "Brier score", kind: "brier", values: each((s) => ({ v: S(s).event.all.brier, ci: S(s).event.all.brierCi })), note: "Lower is better" },
        { key: "logLoss", label: "Log loss", kind: "loss", values: each((s) => ({ v: S(s).event.all.logLoss })) },
        { key: "skill", label: "Brier skill vs base rate", kind: "skill", values: each((s) => ({ v: S(s).event.all.brierSkill })), note: "Error removed against the base rate" },
        { key: "vsLev", label: "Brier vs hindsight lookup", kind: "diff", values: each((s) => base(s, "leverage")), note: "Model − share touched at the same market and leverage in the other releases; below 0 the model wins" },
        { key: "vsNoJump", label: "Brier vs no-jump quote", kind: "diff", values: each((s) => base(s, "noJump")), note: "Model − its own quote without the jump" },
        {
          key: "ece",
          label: "Calibration error",
          kind: "prob",
          values: each((s) => {
            const e = calibrationError(S(s).reliability ?? S(s).event.all.buckets);
            return e ? { v: e.ece } : null;
          }),
          note: "Quote-weighted gap, quoted against touched",
        },
        {
          key: "ece1",
          label: "Calibration error, quotes ≥ 1%",
          kind: "prob",
          values: each((s) => {
            const e = calibrationError(S(s).reliability ?? S(s).event.all.buckets, 0.01);
            return e ? { v: e.ece } : null;
          }),
          note: "Without the easy sub-1% quotes",
        },
      ],
    },
    {
      key: "robust",
      title: "By slice",
      rows: [
        { key: "cpi", label: "CPI, touched ÷ expected", kind: "ratio", values: each(kindRatio("cpi")) },
        { key: "jobs", label: "Jobs, touched ÷ expected", kind: "ratio", values: each(kindRatio("jobs")) },
        { key: "fomc", label: "Fed, touched ÷ expected", kind: "ratio", values: each(kindRatio("fomc")) },
        { key: "prefit", label: "Out of sample (2023 – Nov 2024)", kind: "ratio", values: each(sample("pre-fit")), note: "Releases no fit saw" },
        { key: "fit", label: "2026 (jumps fitted here)", kind: "ratio", values: each(sample("jump-fit")) },
      ],
    },
  ];
}

/**
 * Touched ÷ expected as a heatmap step, signed, −3…3 (above 0: touched more
 * than quoted). Within noise (the interval spans 1) it is at most ±1, a tint;
 * under one expected touch it is 0, too few to tell.
 */
export function heatStep(c: { hits: number; expected: number; ratioCi: Ci | null }): number {
  if (c.expected < 1) return 0;
  const r = c.hits / c.expected;
  const beyond = c.ratioCi ? c.ratioCi[0] > 1 || c.ratioCi[1] < 1 : false;
  const mag = Math.abs(Math.log2(r || 0.125));
  const step = mag >= 1.5 ? 3 : mag >= 0.75 ? 2 : mag >= 0.2 ? 1 : 0;
  return (r >= 1 ? 1 : -1) * (beyond ? step : Math.min(step, 1));
}
