/**
 * The market calendar query: hand-checked rows (data/), rule-generated weekly
 * rows (rules.ts), earnings from Phoenix metadata with overrides, and the
 * liq-odds slate's macro releases beyond the hand-checked month (Fed into
 * 2028, the next jobs/CPI/GDP), merged and de-duplicated by id.
 *
 * Pure and synchronous: callers pass the Phoenix markets they already hold.
 */
import { classifySymbol } from "@/config/models";
import { CALENDAR as MACRO_CALENDAR } from "@/lib/events/calendar";
import { earningsBetween, type EarningsSource } from "@/lib/events/slate";
import type { EventDef } from "@/lib/types";
import { DECEMBER_2026 } from "./data/2026-12";
import { claimsRows, eiaRows } from "./rules";
import { CATEGORY_ORDER, type CalendarKind, type CalendarQuery, type CalendarRow, type Impact } from "./types";

/** Every hand-checked row, oldest first. */
export const STATIC_ROWS: CalendarRow[] = [...DECEMBER_2026].sort((a, b) => a.at - b.at);

const IMPACT_RANK: Record<Impact, number> = { low: 0, medium: 1, high: 2 };

/** Semiconductor names whose earnings also move the semis ETF and the Nasdaq. */
const SEMIS = new Set(["AVGO", "MU", "NVDA", "AMD", "TSM", "INTC", "AMAT", "KLAC", "ASML", "QCOM", "ARM", "TXN", "MRVL", "SKHY", "SNDK"]);
/** Earnings with a crowd question in lib/crowd's catalog. */
const EARNINGS_CROWD: Record<string, string> = { AVGO: "avgo-eps" };

/** A lib/events slate event (macro or earnings) as a calendar row. */
export function rowFromEvent(e: EventDef): CalendarRow {
  if (e.kind === "earnings" && e.symbol) {
    return {
      id: e.id,
      kind: "earnings",
      category: "earnings",
      title: e.title,
      short: `${e.symbol} earnings`,
      at: e.releaseAt,
      timeKnown: true,
      impact: "high",
      moves: { classes: [], symbols: SEMIS.has(e.symbol) ? [e.symbol, "SOXL", "QQQ"] : [e.symbol] },
      source: e.source,
      verified: e.source.name.startsWith("Phoenix") ? "data" : "official",
      ...(e.note ? { note: e.note } : {}),
      ...(EARNINGS_CROWD[e.symbol] ? { crowdKey: EARNINGS_CROWD[e.symbol] } : {}),
      eventId: e.id,
    };
  }
  const kind: CalendarKind = e.kind === "fomc-presser" ? "fomc" : e.kind === "other" ? "politics" : e.kind;
  const category = kind === "fomc" ? "rates" : kind === "cpi" || kind === "pce" ? "inflation" : "jobs-growth";
  const impact: Impact = kind === "gdp" ? "medium" : "high";
  const crowdKey = kind === "fomc" ? "fed" : kind === "cpi" ? "cpi" : kind === "jobs" ? "payrolls" : kind === "pce" ? "core-pce" : kind === "gdp" ? "gdp" : undefined;
  return {
    id: e.id,
    kind,
    category,
    title: e.title,
    short: e.short,
    at: e.releaseAt,
    timeKnown: true,
    impact,
    moves: { classes: e.moves, symbols: ["TLT", "SPY", "QQQ"] },
    source: e.source,
    verified: "official",
    ...(e.note ? { note: e.note } : {}),
    ...(crowdKey ? { crowdKey } : {}),
    eventId: e.id,
  };
}

/** Does this row move this Phoenix symbol (named directly, or through its asset class)? */
export function rowMoves(row: CalendarRow, symbol: string): boolean {
  return row.moves.symbols.includes(symbol) || row.moves.classes.includes(classifySymbol(symbol));
}

export interface CalendarOptions extends CalendarQuery {
  /** Phoenix markets, for earnings rows. */
  markets?: Iterable<EarningsSource>;
  /** "now", used to bound rule-generated rows when the query has no range. */
  now?: number;
}

/**
 * Rows in [from, to], oldest first. With no range: one week back to 90 days
 * ahead of `now` (rule rows would otherwise be unbounded).
 */
export function calendar(q: CalendarOptions = {}): CalendarRow[] {
  const now = q.now ?? Date.now();
  const from = q.from ?? now - 7 * 86_400_000;
  const to = q.to ?? now + 90 * 86_400_000;
  const byId = new Map<string, CalendarRow>();
  const add = (r: CalendarRow) => {
    if (!byId.has(r.id)) byId.set(r.id, r);
  };
  for (const r of STATIC_ROWS) add(r);
  // Macro releases outside the hand-checked month (history, and the slate into 2028).
  for (const e of MACRO_CALENDAR) if (e.releaseAt >= from && e.releaseAt <= to) add(rowFromEvent(e));
  // Ranges reach back a few hours so a release in progress stays listed.
  for (const r of [...eiaRows(from, to), ...claimsRows(from, to)]) add(r);
  if (q.markets) for (const e of earningsBetween(q.markets, from, to)) add(rowFromEvent(e));

  const cats = q.categories?.length ? new Set(q.categories) : null;
  const minRank = q.minImpact ? IMPACT_RANK[q.minImpact] : 0;
  const syms = q.symbols?.length ? q.symbols.map((s) => s.toUpperCase()) : null;
  return [...byId.values()]
    .filter((r) => (r.endAt ?? r.at) >= from && r.at <= to)
    .filter((r) => !cats || cats.has(r.category))
    .filter((r) => IMPACT_RANK[r.impact] >= minRank)
    .filter((r) => !syms || syms.some((s) => rowMoves(r, s)))
    .sort((a, b) => a.at - b.at || IMPACT_RANK[b.impact] - IMPACT_RANK[a.impact] || a.id.localeCompare(b.id));
}

/** The next row (at or after `now`) that moves `symbol`, at least `minImpact`. */
export function nextRowFor(symbol: string, rows: CalendarRow[], now: number, minImpact: Impact = "medium"): CalendarRow | null {
  const min = IMPACT_RANK[minImpact];
  return rows.find((r) => r.at >= now && IMPACT_RANK[r.impact] >= min && rowMoves(r, symbol)) ?? null;
}

/** Rows grouped by ET calendar day ("2026-12-17"), in order, for the Calendar tab. */
export function byDay(rows: CalendarRow[]): { day: string; rows: CalendarRow[] }[] {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
  const out: { day: string; rows: CalendarRow[] }[] = [];
  for (const r of rows) {
    const day = fmt.format(r.at);
    const last = out.at(-1);
    if (last?.day === day) last.rows.push(r);
    else out.push({ day, rows: [r] });
  }
  return out;
}

/** Count of rows per category, for filter chips ("Earnings 3"). */
export function categoryCounts(rows: CalendarRow[]): { category: CalendarRow["category"]; count: number }[] {
  const c = new Map<CalendarRow["category"], number>();
  for (const r of rows) c.set(r.category, (c.get(r.category) ?? 0) + 1);
  return CATEGORY_ORDER.filter((k) => c.has(k)).map((k) => ({ category: k, count: c.get(k)! }));
}
