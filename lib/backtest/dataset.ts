/**
 * Typed reader for the backtest's output (docs/calibration/backtest.json,
 * written by scripts/backtest.mts; method in docs/BACKTEST.md): the live
 * engine's quotes frozen before every CPI print, jobs report and Fed decision
 * from December 2024 to November 2026, scored against whether the path
 * touched each level. Two price sources, scored apart: never pool them with
 * each other or with the live receipts. Pure; nothing is fetched.
 */
import data from "@/docs/calibration/backtest.json";
import type { BacktestKind } from "./releases";

export const BACKTEST_KINDS = ["cpi", "jobs", "fomc"] as const satisfies readonly BacktestKind[];
export const BACKTEST_KIND_LABEL: Record<BacktestKind, string> = { cpi: "CPI", jobs: "Jobs", fomc: "Fed" };

export const BACKTEST_SOURCES = ["reference", "phoenix"] as const;
export type BacktestSource = (typeof BACKTEST_SOURCES)[number];

export type Ci = [number, number];

export interface BacktestBucket {
  lo: number;
  hi: number;
  n: number;
  hits: number;
  meanP: number;
  hitRate: number;
  ci: Ci | null;
  clusters: number;
}

export interface BacktestSummary {
  n: number;
  hits: number;
  clusters: number;
  brier: number | null;
  brierCi: Ci | null;
  logLoss: number | null;
  brierSkill: number | null;
  meanForecast: number | null;
  baseRate: number | null;
  expectedHits: number;
  ratioCi: Ci | null;
  buckets: BacktestBucket[];
}

export interface BacktestSlice {
  n: number;
  hits: number;
  clusters: number;
  brier: number | null;
  brierCi?: Ci | null;
  expectedHits: number;
  ratioCi: Ci | null;
}

/**
 * Release dates split where the v2 jump fits start: they were fitted on 2026's
 * releases, so "before-2026" is out of sample for them and "2026" is not.
 */
export const BACKTEST_PERIODS = ["before-2026", "2026"] as const;
export type BacktestPeriod = (typeof BACKTEST_PERIODS)[number];

export interface BacktestLeverage {
  leverage: number;
  n: number;
  hits: number;
  clusters: number;
  meanP: number;
  hitRate: number;
  ci: Ci | null;
}

export interface BacktestSeries {
  label: string;
  symbols: string[];
  releases: number;
  byKindReleases: Record<BacktestKind, number>;
  windows: { event: number; quiet: number };
  excluded: number;
  span: { from: string; to: string } | null;
  event: { all: BacktestSummary; informative: BacktestSummary };
  quiet: { all: BacktestSummary; informative: BacktestSummary };
  byKind: Record<BacktestKind, BacktestSlice>;
  bySymbol: Record<string, BacktestSlice>;
  byPeriod: Record<BacktestPeriod, { event: BacktestSlice; quiet: BacktestSlice }>;
  byLeverage: BacktestLeverage[];
}

export interface Backtest {
  asOf: string;
  dataset: string;
  method: Record<string, string>;
  window: { minutes: number; releaseOffsetMinutes: number };
  /** The odds model the quotes came from (MODEL_VERSION), and the jumps it used per market and kind. */
  model: { version: string; jumpSdUsed: Record<string, Record<BacktestKind, number>>; jumpSourceUsed: Record<string, Record<BacktestKind, string>> };
  sources: Record<BacktestSource, { label: string; url: string }>;
  releases: { id: string; kind: BacktestKind; at: string }[];
  series: Record<BacktestSource, BacktestSeries>;
}

export const BACKTEST = data as unknown as Backtest;

/** The series with scored quotes, reference first (the longer history). */
export function backtestSeries(b: Backtest = BACKTEST): { source: BacktestSource; s: BacktestSeries }[] {
  return BACKTEST_SOURCES.filter((k) => (b.series[k]?.event.all.n ?? 0) > 0).map((source) => ({ source, s: b.series[source] }));
}

/** Realized touches over expected touches: 1 is calibrated, below 1 overstated, above understated. */
export function ratio(x: { hits: number; expectedHits: number }): number | null {
  return x.expectedHits > 0 ? x.hits / x.expectedHits : null;
}

/** "Dec 2024 – Nov 2026" from a series span. */
export function spanLabel(span: BacktestSeries["span"]): string {
  if (!span) return "";
  const f = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
  return `${f(span.from)} – ${f(span.to)}`;
}

/** The headline a card can quote for one series: sample sizes first, then the score. */
export function headline(s: BacktestSeries) {
  const e = s.event.all;
  const inf = s.event.informative;
  return {
    quotes: e.n,
    releases: s.releases,
    markets: s.symbols.length,
    brier: e.brier,
    brierCi: e.brierCi,
    informative: { n: inf.n, hits: inf.hits, expected: inf.expectedHits, ratio: ratio(inf), ratioCi: inf.ratioCi, brier: inf.brier, brierCi: inf.brierCi },
    quiet: { n: s.quiet.all.n, hits: s.quiet.all.hits, expected: s.quiet.all.expectedHits },
  };
}
