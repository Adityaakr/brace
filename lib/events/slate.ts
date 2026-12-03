/**
 * The slate: scheduled releases that can move Phoenix positions.
 *
 * Macro dates are checked against the publishers' own calendars (links on each
 * event). Earnings come live from Phoenix market metadata (earningsDatesV2),
 * so equity perps get their own rows without a hand-kept list.
 */
import type { AssetClass, EventDef, EventKind, Position } from "@/lib/types";
import { applyEarningsOverride } from "./earnings-overrides";

const ALL: AssetClass[] = ["crypto", "equities", "commodities", "fx", "other"];
const BLS_JOBS = { name: "BLS", url: "https://www.bls.gov/schedule/news_release/empsit.htm" };
const BLS_CPI = { name: "BLS", url: "https://www.bls.gov/schedule/news_release/cpi.htm" };
const FED = { name: "Federal Reserve", url: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm" };

const BEA_GDP = { name: "BEA", url: "https://www.bea.gov/news/schedule" };

/** Day of month of the n-th Sunday of a month (n = 1, 2). */
function nthSunday(y: number, mo: number, n: number): number {
  const first = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay();
  return 1 + ((7 - first) % 7) + 7 * (n - 1);
}

/** Is US daylight time in effect on this ET calendar date (2am switch ignored: releases are daytime)? */
export function isUsDst(y: number, mo: number, d: number): boolean {
  if (mo < 3 || mo > 11) return false;
  if (mo > 3 && mo < 11) return true;
  return mo === 3 ? d >= nthSunday(y, 3, 2) : d < nthSunday(y, 11, 1);
}

/** US Eastern wall-clock time to epoch ms. */
export function easternTime(y: number, mo: number, d: number, h: number, mi = 0): number {
  return Date.UTC(y, mo - 1, d, h + (isUsDst(y, mo, d) ? 4 : 5), mi);
}
const et = easternTime;

/** Data month a release covers: jobs/CPI released in month M report month M−1. */
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const priorMonth = (mo: number) => MONTH[(mo + 10) % 12];

export function jobsRelease(y: number, mo: number, d: number, note?: string): EventDef {
  const id = `jobs-${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return { id, kind: "jobs", title: `US jobs report (${priorMonth(mo)})`, short: "Jobs", releaseAt: et(y, mo, d, 8, 30), sourceZone: "America/New_York", source: BLS_JOBS, moves: ALL, note: note ?? "Nonfarm payrolls and unemployment rate." };
}
export function cpiRelease(y: number, mo: number, d: number, note?: string): EventDef {
  const id = `cpi-${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return { id, kind: "cpi", title: `US CPI (${priorMonth(mo)})`, short: "CPI", releaseAt: et(y, mo, d, 8, 30), sourceZone: "America/New_York", source: BLS_CPI, moves: ALL, ...(note ? { note } : {}) };
}
export function fedDecision(y: number, mo: number, d: number): EventDef {
  const id = `fed-${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return { id, kind: "fomc", title: "Fed decision", short: "Fed", releaseAt: et(y, mo, d, 14, 0), sourceZone: "America/New_York", source: FED, moves: ALL, note: "Statement at 2:00pm ET, press conference at 2:30pm; both inside the 90-minute window." };
}
export function gdpRelease(y: number, mo: number, d: number, quarter: string): EventDef {
  const id = `gdp-${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return { id, kind: "gdp", title: `US GDP (${quarter}, advance)`, short: "GDP", releaseAt: et(y, mo, d, 8, 30), sourceZone: "America/New_York", source: BEA_GDP, moves: ALL };
}

/**
 * Scheduled beyond the current week, so the slate keeps working after Dec 10.
 * Dates from the publishers' calendars as listed by Kalshi on 2026-12-03
 * (Fed decisions through Jan 2028; the next jobs, CPI and GDP releases).
 */
const UPCOMING: EventDef[] = [
  jobsRelease(2027, 1, 8),
  cpiRelease(2027, 1, 13),
  fedDecision(2027, 1, 27),
  gdpRelease(2027, 1, 28, "Q4 2026"),
  fedDecision(2027, 3, 17),
  fedDecision(2027, 4, 28),
  gdpRelease(2027, 4, 29, "Q1 2027"),
  fedDecision(2027, 6, 9),
  fedDecision(2027, 7, 28),
  gdpRelease(2027, 7, 29, "Q2 2027"),
  fedDecision(2027, 9, 15),
  fedDecision(2027, 10, 27),
  fedDecision(2027, 12, 8),
  fedDecision(2028, 1, 26),
];

/** The live slate: verified macro releases from the latest print onward (oldest first). Full history: CALENDAR. */
export const MACRO_EVENTS: EventDef[] = [
  {
    id: "cpi-2026-11-10",
    kind: "cpi",
    title: "US CPI (October)",
    short: "CPI",
    releaseAt: et(2026, 11, 10, 8, 30),
    sourceZone: "America/New_York",
    source: BLS_CPI,
    moves: ALL,
    note: "Printed +0.4% m/m vs 0.3% expected; ~$200M of longs liquidated in five minutes.",
  },
  {
    id: "jobs-2026-12-04",
    kind: "jobs",
    title: "US jobs report (November)",
    short: "Jobs",
    releaseAt: et(2026, 12, 4, 8, 30),
    sourceZone: "America/New_York",
    source: BLS_JOBS,
    moves: ALL,
    note: "Nonfarm payrolls and unemployment rate.",
  },
  {
    id: "fed-2026-12-09",
    kind: "fomc",
    title: "Fed decision",
    short: "Fed",
    releaseAt: et(2026, 12, 9, 14, 0),
    sourceZone: "America/New_York",
    source: FED,
    moves: ALL,
    note: "Statement at 2:00pm ET, press conference at 2:30pm; both inside the 90-minute window.",
  },
  {
    id: "cpi-2026-12-10",
    kind: "cpi",
    title: "US CPI (November)",
    short: "CPI",
    releaseAt: et(2026, 12, 10, 8, 30),
    sourceZone: "America/New_York",
    source: BLS_CPI,
    moves: ALL,
  },
  ...UPCOMING,
];

/** Minimal market shape needed for earnings rows. */
export interface EarningsSource {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  earningsDates?: { date: string; time?: string }[];
}

/**
 * Earnings release time in ET: "bmo" (before market open) ~7:00am,
 * "amc" (after market close) ~4:05pm, unknown -> 4:05pm.
 */
function earningsTime(date: string, time?: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return time === "bmo" ? et(y, mo, d, 7, 0) : et(y, mo, d, 16, 5);
}

/** Earnings rows for equity perps reporting inside [from, to] (epoch ms). */
export function earningsBetween(markets: Iterable<EarningsSource>, from: number, to: number): EventDef[] {
  const out: EventDef[] = [];
  for (const m of markets) {
    // Phoenix's metadata can be stale (MU said Dec 23; Micron reports Dec 17): overrides win.
    for (const e of applyEarningsOverride(m.symbol, m.earningsDates ?? [])) {
      const at = earningsTime(e.date, e.time ?? undefined);
      if (at === null || at < from || at > to) continue;
      out.push({
        id: `earnings-${m.symbol.toLowerCase()}-${e.date}`,
        kind: "earnings",
        title: `${m.name} earnings`,
        short: m.symbol,
        releaseAt: at,
        sourceZone: "America/New_York",
        source: e.override?.source ?? { name: "Phoenix market data", url: `https://app.phoenix.trade/perps/${m.symbol}` },
        moves: ["equities"],
        symbol: m.symbol,
        note:
          (e.time === "bmo" ? "Before the open." : "After the close.") +
          (e.override ? ` Date from the company; Phoenix's metadata says ${e.override.phoenixSaid}.` : ""),
      });
    }
  }
  return out;
}

/** Earnings rows for equity perps reporting inside [now − 1 day, now + horizon]. */
export function earningsEvents(markets: Iterable<EarningsSource>, now: number, horizonDays = 14): EventDef[] {
  return earningsBetween(markets, now - 24 * 3600_000, now + horizonDays * 24 * 3600_000);
}

/** Every event, macro plus earnings, sorted by release time. */
export function allEvents(markets: Iterable<EarningsSource> = [], now = Date.now()): EventDef[] {
  return [...MACRO_EVENTS, ...earningsEvents(markets, now)].sort((a, b) => a.releaseAt - b.releaseAt);
}

/** Window bounds for an event (90 minutes, release 30 minutes in). */
export function eventWindow(e: Pick<EventDef, "releaseAt">, windowMinutes = 90, releaseOffsetMinutes = 30) {
  const start = e.releaseAt - releaseOffsetMinutes * 60_000;
  return { start, end: start + windowMinutes * 60_000 };
}

export type EventPhase = "upcoming" | "live" | "done";

export function phase(e: Pick<EventDef, "releaseAt">, now: number): EventPhase {
  const w = eventWindow(e);
  return now < w.start ? "upcoming" : now < w.end ? "live" : "done";
}

/** Events whose window has not ended, soonest first. */
export function upcomingEvents(events: EventDef[], now = Date.now()): EventDef[] {
  return events.filter((e) => phase(e, now) !== "done").sort((a, b) => a.releaseAt - b.releaseAt);
}

/** How far ahead the near-term slate looks (the "game days" a trader plans around). */
export const SLATE_HORIZON_DAYS = 21;

/**
 * The near-term slate: not-finished events releasing within `days`, and at
 * least the next `min` whatever their distance, soonest first. MACRO_EVENTS
 * runs into 2028; screens and wallet quotes want the next few game days.
 */
export function nearTermEvents(events: EventDef[], now = Date.now(), days = SLATE_HORIZON_DAYS, min = 3): EventDef[] {
  const cutoff = now + days * 86_400_000;
  return upcomingEvents(events, now).filter((e, i) => i < min || e.releaseAt <= cutoff);
}

export function findEvent(events: EventDef[], id: string): EventDef | undefined {
  return events.find((e) => e.id === id);
}

/** Does this event move this position? Earnings only move their own symbol. */
export function eventMoves(e: EventDef, p: Pick<Position, "symbol">, assetClass: AssetClass): boolean {
  if (e.kind === "earnings") return e.symbol === p.symbol;
  return e.moves.includes(assetClass);
}

export const KIND_LABEL: Record<EventKind, string> = {
  jobs: "Jobs report",
  cpi: "CPI",
  fomc: "Fed decision",
  "fomc-presser": "Fed press conference",
  pce: "PCE",
  gdp: "GDP",
  earnings: "Earnings",
  other: "Event",
};
