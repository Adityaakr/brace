/**
 * Past release times the backtest replays, January 2023 to December 4, 2026:
 * every US CPI print, jobs report and Fed decision (the three kinds the live
 * receipts score, with jumps fitted from 2026's releases), and the
 * second-tier prints the engine quotes from priors: PCE, GDP (advance
 * estimates) and PPI. Each date was read from the publisher:
 *
 *  - CPI, jobs, PPI: BLS's archived news releases, whose file names carry the
 *    release date (bls.gov/bls/news-release/{cpi,empsit,ppi}.htm, read through
 *    the Internet Archive because bls.gov refuses scripts), and BLS's release
 *    calendar (bls.ics) for 2025–26. 8:30 New York. October and November 2025
 *    data were delayed or never published (federal shutdown): the rescheduled
 *    dates are used as published.
 *  - Fed: federalreserve.gov/monetarypolicy/fomccalendars.htm, statement at
 *    2:00 New York; 2025–26 times also match Kalshi's KXFEDDECISION strikes.
 *  - PCE (Personal Income and Outlays) and GDP advance estimates: BEA's release
 *    schedule (bea.gov/news/schedule/full, archived December 2023 and January
 *    2024) for 2023–24, and BEA's release_dates.json (exact UTC) and GDP news
 *    archive for 2025–26. After the shutdown BEA published GDP and PCE in the
 *    same minute; such a minute is replayed once, as PCE (`also`).
 *
 * The backtest measures each release minute's volatility spike on BTC's
 * 1-minute klines and reports it per release, so a wrong date shows as a
 * spike near 1.
 */
import type { EventKind } from "@/lib/types";

export type BacktestKind = "cpi" | "jobs" | "fomc" | "ppi" | "pce" | "gdp";

/** The kinds the live receipts score, with jumps fitted from 2026's releases: the headline series. */
export const CORE_KINDS = ["cpi", "jobs", "fomc"] as const satisfies readonly BacktestKind[];
/** Second-tier prints, quoted from the engine's prior jumps (no fit): scored apart from the headline. */
export const SECOND_TIER_KINDS = ["pce", "gdp", "ppi"] as const satisfies readonly BacktestKind[];
export const ALL_KINDS: readonly BacktestKind[] = [...CORE_KINDS, ...SECOND_TIER_KINDS];

/**
 * The odds engine's event kind each release is quoted as. PPI has no kind of
 * its own (it is not on the slate): it is quoted as the engine's generic
 * "other" release, the jump any unlisted print would get.
 */
export const ENGINE_KIND: Record<BacktestKind, EventKind> = { cpi: "cpi", jobs: "jobs", fomc: "fomc", ppi: "other", pce: "pce", gdp: "gdp" };

export interface Release {
  /** Stable id, e.g. "cpi-2025-03-12". */
  id: string;
  kind: BacktestKind;
  /** Release time, epoch ms UTC. */
  at: number;
  /** Another release published in the same minute (scored once, as this one). */
  also?: string;
}

/** 8:30 (or hh:mm) New York time on a date, as epoch ms UTC (US DST rules). */
export function nyTime(date: string, hh = 8, mm = 30): number {
  const [y, mo, day] = date.split("-").map(Number) as [number, number, number];
  const nthSun = (m: number, n: number) => {
    const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    return 1 + ((7 - first) % 7) + 7 * (n - 1);
  };
  const dst = mo > 3 && mo < 11 ? true : mo === 3 ? day >= nthSun(3, 2) : mo === 11 ? day < nthSun(11, 1) : false;
  return Date.UTC(y, mo - 1, day, hh + (dst ? 4 : 5), mm);
}

/** No release on or after this instant is replayed: the dataset's fixed end (the Dec 4, 2026 jobs report is the last). */
export const DATA_THROUGH = Date.UTC(2026, 11, 5);

const CPI = [
  "2023-01-12", "2023-02-14", "2023-03-14", "2023-04-12", "2023-05-10", "2023-06-13", "2023-07-12", "2023-08-10", "2023-09-13", "2023-10-12", "2023-11-14", "2023-12-12",
  "2024-01-11", "2024-02-13", "2024-03-12", "2024-04-10", "2024-05-15", "2024-06-12", "2024-07-11", "2024-08-14", "2024-09-11", "2024-10-10", "2024-11-13", "2024-12-11",
  "2025-01-15", "2025-02-12", "2025-03-12", "2025-04-10", "2025-05-13", "2025-06-11", "2025-07-15", "2025-08-12", "2025-09-11", "2025-10-24", "2025-12-18",
  "2026-01-13", "2026-02-13", "2026-03-11", "2026-04-10", "2026-05-12", "2026-06-10", "2026-07-14", "2026-08-12", "2026-09-11", "2026-10-14", "2026-11-10",
];
const JOBS = [
  "2023-01-06", "2023-02-03", "2023-03-10", "2023-04-07", "2023-05-05", "2023-06-02", "2023-07-07", "2023-08-04", "2023-09-01", "2023-10-06", "2023-11-03", "2023-12-08",
  "2024-01-05", "2024-02-02", "2024-03-08", "2024-04-05", "2024-05-03", "2024-06-07", "2024-07-05", "2024-08-02", "2024-09-06", "2024-10-04", "2024-11-01", "2024-12-06",
  "2025-01-10", "2025-02-07", "2025-03-07", "2025-04-04", "2025-05-02", "2025-06-06", "2025-07-03", "2025-08-01", "2025-09-05", "2025-11-20", "2025-12-16",
  "2026-01-09", "2026-02-11", "2026-03-06", "2026-04-03", "2026-05-08", "2026-06-05", "2026-07-02", "2026-08-07", "2026-09-04", "2026-10-02", "2026-11-06", "2026-12-04",
];
const FOMC_UTC = [
  "2023-02-01T19:00Z", "2023-03-22T18:00Z", "2023-05-03T18:00Z", "2023-06-14T18:00Z", "2023-07-26T18:00Z", "2023-09-20T18:00Z", "2023-11-01T18:00Z", "2023-12-13T19:00Z",
  "2024-01-31T19:00Z", "2024-03-20T18:00Z", "2024-05-01T18:00Z", "2024-06-12T18:00Z", "2024-07-31T18:00Z", "2024-09-18T18:00Z", "2024-11-07T19:00Z", "2024-12-18T19:00Z",
  "2025-01-29T19:00Z", "2025-03-19T18:00Z", "2025-05-07T18:00Z", "2025-06-18T18:00Z", "2025-07-30T18:00Z", "2025-09-17T18:00Z", "2025-10-29T18:00Z", "2025-12-10T19:00Z",
  "2026-01-28T19:00Z", "2026-03-18T18:00Z", "2026-04-29T18:00Z", "2026-06-17T18:00Z", "2026-07-29T18:00Z", "2026-09-16T18:00Z", "2026-10-28T18:00Z",
];
const PPI = [
  "2023-01-18", "2023-02-16", "2023-03-15", "2023-04-13", "2023-05-11", "2023-06-14", "2023-07-13", "2023-08-11", "2023-09-14", "2023-10-11", "2023-11-15", "2023-12-13",
  "2024-01-12", "2024-02-16", "2024-03-14", "2024-04-11", "2024-05-14", "2024-06-13", "2024-07-12", "2024-08-13", "2024-09-12", "2024-10-11", "2024-11-14", "2024-12-12",
  "2025-01-14", "2025-02-13", "2025-03-13", "2025-04-11", "2025-05-15", "2025-06-12", "2025-07-16", "2025-08-14", "2025-09-10", "2025-11-25",
  "2026-01-14", "2026-01-30", "2026-02-27", "2026-03-18", "2026-04-14", "2026-05-13", "2026-06-11", "2026-07-15", "2026-08-13", "2026-09-10", "2026-10-15", "2026-11-13",
];
/** PCE: 8:30 New York for 2023–24 (one at 10:00), exact UTC from BEA's release_dates.json for 2025–26. */
const PCE_UTC = [
  ...["2023-01-27", "2023-02-24", "2023-03-31", "2023-04-28", "2023-05-26", "2023-06-30", "2023-07-28", "2023-08-31", "2023-09-29", "2023-10-27", "2023-11-30", "2023-12-22"].map((d) => nyTime(d)),
  ...["2024-01-26", "2024-02-29", "2024-03-29", "2024-04-26", "2024-05-31", "2024-06-28", "2024-07-26", "2024-08-30", "2024-09-27", "2024-10-31"].map((d) => nyTime(d)),
  nyTime("2024-11-27", 10, 0),
  nyTime("2024-12-20"),
  ...[
    "2025-01-31T13:30Z", "2025-02-28T13:30Z", "2025-03-28T12:30Z", "2025-04-30T14:00Z", "2025-05-30T12:30Z", "2025-06-27T12:30Z", "2025-07-31T12:30Z", "2025-08-29T12:30Z",
    "2025-09-26T12:30Z", "2025-12-05T15:00Z", "2026-01-22T15:00Z", "2026-02-20T13:30Z", "2026-03-13T12:30Z", "2026-04-09T12:30Z", "2026-04-30T12:30Z", "2026-05-28T12:30Z",
    "2026-06-25T12:30Z", "2026-07-30T12:30Z", "2026-08-26T12:30Z", "2026-09-30T12:30Z", "2026-10-29T12:30Z", "2026-11-25T13:30Z",
  ].map((s) => Date.parse(s)),
];
/** GDP advance estimates (Q3 2025's was replaced by an "initial" estimate on Dec 23, 2025, after the shutdown). */
const GDP_UTC = [
  ...["2023-01-26", "2023-04-27", "2023-07-27", "2023-10-26", "2024-01-25", "2024-04-25", "2024-07-25", "2024-10-30"].map((d) => nyTime(d)),
  ...["2025-01-30T13:30Z", "2025-04-30T12:30Z", "2025-07-30T12:30Z", "2025-12-23T13:30Z", "2026-02-20T13:30Z", "2026-04-30T12:30Z", "2026-07-30T12:30Z", "2026-10-29T12:30Z"].map((s) => Date.parse(s)),
];

/** When two releases share a minute, the earlier kind here is kept and the other noted in `also`. */
const PRIORITY: BacktestKind[] = ["fomc", "cpi", "jobs", "pce", "gdp", "ppi"];
const KIND_NAME: Record<BacktestKind, string> = { cpi: "CPI", jobs: "jobs report", fomc: "Fed decision", ppi: "PPI", pce: "PCE", gdp: "GDP advance estimate" };

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

function build(): Release[] {
  const all: Release[] = [
    ...CPI.map((d) => ({ id: `cpi-${d}`, kind: "cpi" as const, at: nyTime(d) })),
    ...JOBS.map((d) => ({ id: `jobs-${d}`, kind: "jobs" as const, at: nyTime(d) })),
    ...FOMC_UTC.map((s) => ({ id: `fomc-${s.slice(0, 10)}`, kind: "fomc" as const, at: Date.parse(s) })),
    ...PPI.map((d) => ({ id: `ppi-${d}`, kind: "ppi" as const, at: nyTime(d) })),
    ...PCE_UTC.map((t) => ({ id: `pce-${iso(t)}`, kind: "pce" as const, at: t })),
    ...GDP_UTC.map((t) => ({ id: `gdp-${iso(t)}`, kind: "gdp" as const, at: t })),
  ].filter((r) => r.at < DATA_THROUGH);
  const byMinute = new Map<number, Release>();
  for (const r of [...all].sort((a, b) => PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind))) {
    const kept = byMinute.get(r.at);
    if (kept) kept.also = kept.also ? `${kept.also}, ${KIND_NAME[r.kind]}` : KIND_NAME[r.kind];
    else byMinute.set(r.at, { ...r });
  }
  return [...byMinute.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

export const RELEASES: Release[] = build();

/**
 * Other scheduled US releases (PPI, PCE, GDP revisions) around the span. Not
 * replayed: used only to keep quiet control windows off release days.
 */
const OTHER_RELEASE_DAYS = [
  "2024-12-12", "2024-12-20",
  "2025-01-14", "2025-01-31", "2025-02-13", "2025-02-28", "2025-03-13", "2025-03-28", "2025-04-11", "2025-04-30", "2025-05-15", "2025-05-30",
  "2025-06-12", "2025-06-27", "2025-07-16", "2025-07-31", "2025-08-14", "2025-08-29", "2025-09-10", "2025-09-26", "2025-11-25", "2025-12-05",
  "2026-01-14", "2026-01-22", "2026-01-30", "2026-02-20", "2026-02-27", "2026-03-13", "2026-03-18", "2026-04-09", "2026-04-14", "2026-04-30",
  "2026-05-13", "2026-05-28", "2026-06-11", "2026-06-25", "2026-07-15", "2026-07-30", "2026-08-13", "2026-08-26", "2026-09-10", "2026-09-30",
  "2026-10-15", "2026-10-29", "2026-11-13", "2026-11-25",
];

const DAY = 86_400_000;
const dayOf = (ms: number) => Math.floor(ms / DAY);

/** UTC days with any scheduled US release (replayed or not). */
export const RELEASE_DAYS: ReadonlySet<number> = new Set([
  ...RELEASES.map((r) => dayOf(r.at)),
  ...OTHER_RELEASE_DAYS.map((d) => dayOf(Date.parse(`${d}T12:00:00Z`))),
]);

/**
 * The quiet control for a release: the same clock window 7 days earlier, or
 * the nearest of 6, 8, 5, 9 days earlier whose day has no scheduled release
 * and is a weekday (a weekend window would understate a quiet weekday).
 */
export function quietOffsetDays(at: number, releaseDays: ReadonlySet<number> = RELEASE_DAYS): number | null {
  for (const k of [7, 6, 8, 5, 9]) {
    const t = at - k * DAY;
    const wd = new Date(t).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    if (!releaseDays.has(dayOf(t))) return k;
  }
  return null;
}

/** "2023–24 and Dec 2024": the period a release falls in, for out-of-sample splits (see BACKTEST_PERIODS). */
export function periodOf(at: number): "pre-fit" | "touch-fit" | "jump-fit" {
  // v2's jumps were fitted on 2026's releases (Phoenix marks); TOUCH_JUMP_FACTOR was chosen on
  // Dec 2024 – Nov 2026 windows. Releases before Dec 2024 informed neither.
  if (at < Date.UTC(2024, 11, 1)) return "pre-fit";
  if (at < Date.UTC(2026, 0, 1)) return "touch-fit";
  return "jump-fit";
}
