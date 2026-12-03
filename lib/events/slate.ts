/**
 * The slate: scheduled releases that can move Phoenix positions.
 *
 * Macro dates are checked against the publishers' own calendars (links on each
 * event). Earnings come live from Phoenix market metadata (earningsDatesV2),
 * so equity perps get their own rows without a hand-kept list.
 */
import type { AssetClass, EventDef, EventKind, Position } from "@/lib/types";

const ALL: AssetClass[] = ["crypto", "equities", "commodities", "fx", "other"];
const BLS_JOBS = { name: "BLS", url: "https://www.bls.gov/schedule/news_release/empsit.htm" };
const BLS_CPI = { name: "BLS", url: "https://www.bls.gov/schedule/news_release/cpi.htm" };
const FED = { name: "Federal Reserve", url: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm" };

/** ET wall-clock to epoch ms. December/November dates are EST (UTC−5). */
function et(y: number, mo: number, d: number, h: number, mi = 0): number {
  // US DST 2026 ends Nov 1; all dates here fall in EST.
  return Date.UTC(y, mo - 1, d, h + 5, mi);
}

/** Verified macro releases (newest last). */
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
  const [h, mi] = time === "bmo" ? [7, 0] : [16, 5];
  // Approximate DST: EDT (UTC−4) from mid-March to early November.
  const dst = mo > 3 && mo < 11 ? true : mo === 3 ? d >= 8 : mo === 11 ? d < 1 : false;
  return Date.UTC(y, mo - 1, d, h + (dst ? 4 : 5), mi);
}

/** Earnings rows for equity perps reporting inside [now − 1 day, now + horizon]. */
export function earningsEvents(markets: Iterable<EarningsSource>, now: number, horizonDays = 14): EventDef[] {
  const out: EventDef[] = [];
  const lo = now - 24 * 3600_000;
  const hi = now + horizonDays * 24 * 3600_000;
  for (const m of markets) {
    for (const e of m.earningsDates ?? []) {
      const at = earningsTime(e.date, e.time);
      if (at === null || at < lo || at > hi) continue;
      out.push({
        id: `earnings-${m.symbol.toLowerCase()}-${e.date}`,
        kind: "earnings",
        title: `${m.name} earnings`,
        short: m.symbol,
        releaseAt: at,
        sourceZone: "America/New_York",
        source: { name: "Phoenix market data", url: `https://app.phoenix.trade/perps/${m.symbol}` },
        moves: ["equities"],
        symbol: m.symbol,
        note: e.time === "bmo" ? "Before the open." : "After the close.",
      });
    }
  }
  return out;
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
