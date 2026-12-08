/**
 * Typed reader for the backtest's output (docs/calibration/backtest.json,
 * written by scripts/backtest.mts; method in docs/BACKTEST.md): the live
 * engine's quotes frozen before every CPI print, jobs report, Fed decision,
 * PCE, GDP advance estimate and PPI from January 2023 to December 2026,
 * scored against whether the path touched each level. Two price sources,
 * scored apart: never pool them with each other or with the live receipts.
 * Pure; nothing is fetched.
 */
import data from "@/docs/calibration/backtest.json";
import type { BacktestKind } from "./releases";

/** The headline kinds: those the live receipts score, with fitted jumps. */
export const BACKTEST_KINDS = ["cpi", "jobs", "fomc"] as const satisfies readonly BacktestKind[];
/** Second-tier prints, scored apart from the headline (prior jumps, no fit). */
export const SECOND_TIER = ["pce", "gdp", "ppi"] as const satisfies readonly BacktestKind[];
export const BACKTEST_KIND_LABEL: Record<BacktestKind, string> = { cpi: "CPI", jobs: "Jobs", fomc: "Fed", pce: "PCE", gdp: "GDP", ppi: "PPI" };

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
  logLoss?: number | null;
  expectedHits: number;
  ratioCi: Ci | null;
}

/**
 * Release dates split where the v2 jump fits start: they were fitted on 2026's
 * releases, so "before-2026" is out of sample for them and "2026" is not.
 */
export const BACKTEST_PERIODS = ["before-2026", "2026"] as const;
export type BacktestPeriod = (typeof BACKTEST_PERIODS)[number];

/**
 * What each release informed. pre-fit (before Dec 2024): neither the jump fit
 * nor the touch factor saw it, out of sample for v2.1 as a whole. touch-fit
 * (Dec 2024 – 2025): the ×1.3 touch factor was chosen with these windows in
 * view. jump-fit (2026): the jumps were fitted on these releases.
 */
export const BACKTEST_SAMPLES = ["pre-fit", "touch-fit", "jump-fit"] as const;
export type BacktestSample = (typeof BACKTEST_SAMPLES)[number];

export interface BacktestLeverage {
  leverage: number;
  n: number;
  hits: number;
  clusters: number;
  meanP: number;
  hitRate: number;
  ci: Ci | null;
  /** Markets quoted at this leverage (those whose max leverage reaches it). */
  symbols?: number;
}

export interface BaselineComparison {
  n: number;
  clusters: number;
  model: { brier: number; logLoss: number };
  baseline: { brier: number; logLoss: number };
  brierSkill: number | null;
  brierDiffCi: Ci | null;
  logLossDiffCi: Ci | null;
}

export interface BacktestSymbol extends BacktestSlice {
  maxLeverage: number | null;
  /** First release scored for this market on this source. */
  from: string;
  informative: { n: number; hits: number; expectedHits: number };
  quiet: BacktestSlice;
}

export interface BacktestSeries {
  label: string;
  kinds?: BacktestKind[];
  symbols: string[];
  releases: number;
  byKindReleases: Partial<Record<BacktestKind, number>>;
  windows: { event: number; quiet: number };
  excluded: number;
  span: { from: string; to: string } | null;
  event: { all: BacktestSummary; informative: BacktestSummary };
  quiet: { all: BacktestSummary; informative: BacktestSummary };
  /** Finer buckets for the reliability diagram. */
  reliability?: BacktestBucket[];
  /** Leave-one-release-out naive forecasts on the same release-window quotes. */
  baselines?: { climatology: BaselineComparison; leverage: BaselineComparison; noJump: BaselineComparison } | null;
  byKind: Partial<Record<BacktestKind, BacktestSlice & { quiet?: BacktestSlice }>>;
  bySymbol: Record<string, BacktestSlice & Partial<BacktestSymbol>>;
  byPeriod: Record<BacktestPeriod, { event: BacktestSlice; quiet: BacktestSlice }>;
  byYear?: Record<string, { event: BacktestSlice; quiet: BacktestSlice }>;
  bySample?: Record<BacktestSample, { event: BacktestSlice; quiet: BacktestSlice }>;
  byLeverage: BacktestLeverage[];
}

export interface RecentQuote {
  p: number;
  hit: boolean;
  distance: number;
}

export interface RecentMarket {
  symbol: string;
  source: BacktestSource;
  open: number;
  low: number;
  high: number;
  close: number;
  at20: { long: RecentQuote; short: RecentQuote } | null;
  top: { leverage: number; long: RecentQuote; short: RecentQuote };
  /** Public URL of the candles the window was checked against. */
  data: string;
}

export interface RecentRelease {
  id: string;
  kind: BacktestKind;
  at: string;
  also?: string;
  markets: RecentMarket[];
}

export interface Backtest {
  asOf: string;
  dataThrough?: string;
  dataset: string;
  method: Record<string, string>;
  window: { minutes: number; releaseOffsetMinutes: number };
  /** The odds model the quotes came from (MODEL_VERSION), and the jumps it used per market and kind. */
  model: { version: string; jumpSdUsed: Record<string, Partial<Record<BacktestKind, number>>>; jumpSourceUsed: Record<string, Partial<Record<BacktestKind, string>>> };
  sources: Record<BacktestSource, { label: string; url: string; tried?: number }>;
  listings?: Record<BacktestSource, Record<string, string | null>>;
  releases: { id: string; kind: BacktestKind; at: string; also?: string; spike?: { reference: number | null } }[];
  /** Releases with at least one scored release window, on any source. */
  releasesScored?: number;
  series: Record<BacktestSource, BacktestSeries>;
  secondTier?: Record<BacktestSource, BacktestSeries>;
  recent?: RecentRelease[];
  excludedByReason?: Record<BacktestSource, Record<string, number>>;
  run?: { windows: number; quotes: number };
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
