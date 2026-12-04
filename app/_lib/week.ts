/**
 * The landing's Events section: the seven kinds of scheduled event, and the
 * coming week laid out by New York calendar day.
 *
 * Pure and synchronous: the section renders from `home.calendar` (already
 * fetched and cached upstream), so nothing here touches the network. One
 * pass over the rows buckets them by day; one formatter is shared across
 * calls.
 */
import type { CalendarKind, CalendarRow, Impact } from "@/lib/calendar";
import type { AssetClass } from "@/lib/types";
import { movedMarkets } from "./eventrisk";

export type EventTypeId = "us-data" | "central-banks" | "earnings" | "unlocks" | "lockups" | "expiries" | "games";

export interface EventType {
  id: EventTypeId;
  t: string;
  ex: string;
  /** What it can move, as short chips. */
  moves: string[];
  /** Calendar kinds that belong to this type. */
  kinds: CalendarKind[];
  /** The highest impact the calendar gives any event of this type (calendar.test.ts keeps it honest). */
  peak: Impact;
}

export const EVENT_TYPES: EventType[] = [
  {
    id: "us-data",
    t: "US data",
    ex: "Jobs, CPI, PCE",
    moves: ["Crypto majors", "Nasdaq names", "FX"],
    kinds: ["cpi", "ppi", "pce", "import-prices", "jobs", "claims", "jolts", "sentiment", "ism", "retail-sales", "industrial-production", "gdp", "trade"],
    peak: "high",
  },
  {
    id: "central-banks",
    t: "Central banks",
    ex: "Fed, ECB, Bank of England, Bank of Japan",
    moves: ["FX pairs", "BTC", "Rate-sensitive stocks"],
    kinds: ["fomc", "fomc-minutes", "boc", "snb", "ecb", "boe", "boj"],
    peak: "high",
  },
  {
    id: "earnings",
    t: "Earnings",
    ex: "Broadcom, NVIDIA and every other stock perp",
    moves: ["That stock", "Its sector"],
    kinds: ["earnings"],
    peak: "high",
  },
  {
    id: "unlocks",
    t: "Token unlocks",
    ex: "Scheduled supply releases",
    moves: ["That token"],
    kinds: ["unlock"],
    peak: "medium",
  },
  {
    id: "lockups",
    t: "Lock-up expiries",
    ex: "SPCX on December 8",
    moves: ["That stock"],
    kinds: ["lockup"],
    peak: "medium",
  },
  {
    id: "expiries",
    t: "Options expiries",
    ex: "Deribit's Friday expiries",
    moves: ["BTC", "ETH"],
    kinds: ["expiry"],
    peak: "medium",
  },
  {
    id: "games",
    t: "Games",
    ex: "NFL and soccer",
    moves: ["Outcome tokens"],
    kinds: ["sports"],
    peak: "low",
  },
];

const TYPE_BY_KIND = new Map<CalendarKind, EventTypeId>(EVENT_TYPES.flatMap((t) => t.kinds.map((k) => [k, t.id] as const)));

/** Which of the seven types a calendar row belongs to; null for rows outside them (auctions, EIA, politics, session hours). */
export function eventTypeOf(kind: CalendarKind): EventTypeId | null {
  return TYPE_BY_KIND.get(kind) ?? null;
}

export const IMPACT_RANK: Record<Impact, number> = { low: 0, medium: 1, high: 2 };

/* ---------- The week, by New York calendar day ---------- */

const ET = "America/New_York";
let dayFmt: Intl.DateTimeFormat | null = null;

/** "2026-12-04": the New York calendar date of an instant. */
export function etDayKey(t: number): string {
  dayFmt ??= new Intl.DateTimeFormat("en-CA", { timeZone: ET, year: "numeric", month: "2-digit", day: "2-digit" });
  return dayFmt.format(t);
}

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface WeekDay {
  /** New York date, YYYY-MM-DD. */
  key: string;
  dow: string;
  day: number;
  mon: string;
  today: boolean;
  /** That day's rows, time order, highest impact first on ties. */
  rows: CalendarRow[];
  /** The day's highest impact, or null on a quiet day. */
  peak: Impact | null;
}

/**
 * `days` New York calendar days from today, each with its rows. Date
 * arithmetic runs on the calendar date itself (not on now + n × 24 h), so a
 * daylight-saving change cannot skip or repeat a day.
 */
export function weekDays(rows: readonly CalendarRow[], now: number, days = 7): WeekDay[] {
  const [y, m, d] = etDayKey(now).split("-").map(Number) as [number, number, number];
  const out: WeekDay[] = [];
  const index = new Map<string, WeekDay>();
  for (let i = 0; i < days; i++) {
    const date = new Date(Date.UTC(y, m - 1, d + i, 12));
    const key = date.toISOString().slice(0, 10);
    const day: WeekDay = { key, dow: DOW[date.getUTCDay()]!, day: date.getUTCDate(), mon: MON[date.getUTCMonth()]!, today: i === 0, rows: [], peak: null };
    out.push(day);
    index.set(key, day);
  }
  for (const r of rows) {
    const day = index.get(etDayKey(r.at));
    if (!day) continue;
    day.rows.push(r);
    if (!day.peak || IMPACT_RANK[r.impact] > IMPACT_RANK[day.peak]) day.peak = r.impact;
  }
  for (const day of out) day.rows.sort((a, b) => a.at - b.at || IMPACT_RANK[b.impact] - IMPACT_RANK[a.impact]);
  return out;
}

/* ---------- What an event moves, in words ---------- */

const CLASS_WORD: Record<AssetClass, string> = { crypto: "crypto", equities: "stocks", commodities: "commodities", fx: "FX", other: "other markets" };

/** "a", "a and b", "a, b and c". */
export function andList(parts: readonly string[]): string {
  return parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * The Phoenix perps a row moves, said the way the calendar states it: whole
 * classes by name ("crypto, stocks and FX"), and the markets it names one by
 * one (largest open interest first, at most `max`). A class-wide row lists no
 * single tickers: "EURUSD, USDJPY and 112 more" would say less than "FX".
 */
export function movesSummary<T extends { symbol: string; assetClass: AssetClass; oiUsd: number }>(
  row: CalendarRow,
  markets: readonly T[],
  max = 3,
): { count: number; named: T[]; text: string } {
  const moved = movedMarkets(row, markets as T[]);
  const classes = row.moves.classes.filter((c) => moved.some((m) => m.assetClass === c));
  const singles = moved.filter((m) => row.moves.symbols.includes(m.symbol) && !classes.includes(m.assetClass));
  const named = singles.slice(0, max);
  const rest = singles.length - named.length;
  const parts = [...classes.map((c) => CLASS_WORD[c]), ...named.map((m) => m.symbol), ...(rest > 0 ? [`${rest} more`] : [])];
  return { count: moved.length, named, text: andList(parts) };
}
