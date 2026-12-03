/**
 * The full event calendar: every 2026 macro release Brace knows about, the
 * live slate (MACRO_EVENTS, which runs into 2028 for the Fed), and equity
 * earnings from Phoenix market metadata, over any date range.
 *
 * History dates: BLS 2026 schedule for jobs and CPI, Kalshi's settled
 * KXFEDDECISION events for the Fed. Each was checked against Phoenix's own
 * 1-minute BTC mark: every one shows a volatility spike in the release minute
 * (1.8–14× a normal minute; scripts/calibrate-jumps.mjs,
 * docs/calibration/jumps-2026-12-03.json).
 */
import type { EventDef, EventKind } from "@/lib/types";
import { cpiRelease, earningsBetween, type EarningsSource, fedDecision, jobsRelease, MACRO_EVENTS } from "./slate";

const md = (s: string) => s.split("-").map(Number) as [number, number];

/** 2026 releases before the live slate starts (Nov 10 CPI). */
export const HISTORY_EVENTS: EventDef[] = [
  ...["01-09", "02-06", "03-06", "04-03", "05-08", "06-05", "07-02", "08-07", "09-04", "10-02", "11-06"].map((d) => jobsRelease(2026, ...md(d))),
  ...["01-13", "02-11", "03-11", "04-10", "05-12", "06-10", "07-14", "08-12", "09-11", "10-14"].map((d) => cpiRelease(2026, ...md(d))),
  ...["01-28", "03-18", "04-29", "06-17", "07-29", "09-16", "10-28"].map((d) => fedDecision(2026, ...md(d))),
];

/** Every macro release, history and scheduled, oldest first, unique by id. */
export const CALENDAR: EventDef[] = (() => {
  const byId = new Map<string, EventDef>();
  for (const e of [...HISTORY_EVENTS, ...MACRO_EVENTS]) if (!byId.has(e.id)) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => a.releaseAt - b.releaseAt);
})();

export interface CalendarQuery {
  /** Epoch ms, inclusive. Default: no lower bound. */
  from?: number;
  /** Epoch ms, inclusive. Default: no upper bound. */
  to?: number;
  kinds?: EventKind[];
  /** Equity perps whose earnings dates to include (Phoenix markets). */
  markets?: Iterable<EarningsSource>;
}

/** Macro calendar plus earnings in [from, to], filtered by kind, oldest first. */
export function calendarEvents(q: CalendarQuery = {}): EventDef[] {
  const from = q.from ?? -Infinity;
  const to = q.to ?? Infinity;
  const kinds = q.kinds?.length ? new Set(q.kinds) : null;
  const macro = CALENDAR.filter((e) => e.releaseAt >= from && e.releaseAt <= to);
  const earnings = q.markets && (!kinds || kinds.has("earnings")) ? earningsBetween(q.markets, from, to) : [];
  return [...macro, ...earnings]
    .filter((e) => !kinds || kinds.has(e.kind))
    .sort((a, b) => a.releaseAt - b.releaseAt);
}
