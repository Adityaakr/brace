/**
 * Past release times the backtest replays: every US CPI print, jobs report and
 * Fed decision from December 2024 to November 2026, the three kinds the live
 * receipts quote. Same sources as lib/reactions (scripts/reactions.mts):
 *
 *  - CPI and jobs: the BLS release calendar (bls.ics), 8:30 ET. October and
 *    November 2025 data were delayed or never published (federal shutdown),
 *    so the rescheduled dates are used as published. December 2024 dates are
 *    from the BLS 2024 schedule.
 *  - Fed: decision times from Kalshi KXFEDDECISION strike_date (2:00 ET).
 *
 * The backtest checks each date for a volatility spike in the release minute
 * and reports it per event, so a wrong date shows up as a spike near 1.
 */

export type BacktestKind = "cpi" | "jobs" | "fomc";

export interface Release {
  /** Stable id, e.g. "cpi-2025-03-12". */
  id: string;
  kind: BacktestKind;
  /** Release time, epoch ms UTC. */
  at: number;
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

const CPI = [
  "2024-12-11",
  "2025-01-15", "2025-02-12", "2025-03-12", "2025-04-10", "2025-05-13", "2025-06-11", "2025-07-15", "2025-08-12", "2025-09-11", "2025-10-24", "2025-12-18",
  "2026-01-13", "2026-02-13", "2026-03-11", "2026-04-10", "2026-05-12", "2026-06-10", "2026-07-14", "2026-08-12", "2026-09-11", "2026-10-14", "2026-11-10",
];
const JOBS = [
  "2024-12-06",
  "2025-01-10", "2025-02-07", "2025-03-07", "2025-04-04", "2025-05-02", "2025-06-06", "2025-07-03", "2025-08-01", "2025-09-05", "2025-11-20", "2025-12-16",
  "2026-01-09", "2026-02-11", "2026-03-06", "2026-04-03", "2026-05-08", "2026-06-05", "2026-07-02", "2026-08-07", "2026-09-04", "2026-10-02", "2026-11-06",
];
const FOMC_UTC = [
  "2024-12-18T19:00Z",
  "2025-01-29T19:00Z", "2025-03-19T18:00Z", "2025-05-07T18:00Z", "2025-06-18T18:00Z", "2025-07-30T18:00Z", "2025-09-17T18:00Z", "2025-10-29T18:00Z", "2025-12-10T19:00Z",
  "2026-01-28T19:00Z", "2026-03-18T18:00Z", "2026-04-29T18:00Z", "2026-06-17T18:00Z", "2026-07-29T18:00Z", "2026-09-16T18:00Z", "2026-10-28T18:00Z",
];

/**
 * Other scheduled US releases (PPI, PCE) in the same span. Not replayed: the
 * live slate does not quote them. Used only to keep quiet control windows off
 * release days.
 */
const OTHER_RELEASE_DAYS = [
  "2024-12-12", "2024-12-20",
  "2025-01-14", "2025-01-31", "2025-02-13", "2025-02-28", "2025-03-13", "2025-03-28", "2025-04-11", "2025-04-30", "2025-05-15", "2025-05-30",
  "2025-06-12", "2025-06-27", "2025-07-16", "2025-07-31", "2025-08-14", "2025-08-29", "2025-09-10", "2025-09-26", "2025-11-25", "2025-12-05",
  "2026-01-14", "2026-01-22", "2026-01-30", "2026-02-20", "2026-02-27", "2026-03-13", "2026-03-18", "2026-04-09", "2026-04-14", "2026-04-30",
  "2026-05-13", "2026-05-28", "2026-06-11", "2026-06-25", "2026-07-15", "2026-07-30", "2026-08-13", "2026-08-26", "2026-09-10", "2026-09-30",
  "2026-10-15", "2026-10-29", "2026-11-13", "2026-11-25",
];

export const RELEASES: Release[] = [
  ...CPI.map((d) => ({ id: `cpi-${d}`, kind: "cpi" as const, at: nyTime(d) })),
  ...JOBS.map((d) => ({ id: `jobs-${d}`, kind: "jobs" as const, at: nyTime(d) })),
  ...FOMC_UTC.map((s) => ({ id: `fomc-${s.slice(0, 10)}`, kind: "fomc" as const, at: Date.parse(s) })),
].sort((a, b) => a.at - b.at);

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
