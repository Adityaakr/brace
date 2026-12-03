/**
 * The market calendar: central banks, US data, Treasury supply, earnings,
 * unlocks and expiries, market hours, politics and sports, each with impact,
 * the Phoenix markets it moves and a source link. See docs/DATA.md.
 *
 *   calendar({ from, to, categories, symbols, minImpact, markets })  pure query
 *   liveCalendar(q)                                                  + Phoenix earnings + consensus overlay
 */
import { getMarkets } from "@/lib/phoenix/markets";
import { calendar, type CalendarOptions } from "./calendar";
import { consensusSource, overlayConsensus } from "./consensus";
import type { CalendarRow } from "./types";

export * from "./types";
export { calendar, byDay, categoryCounts, nextRowFor, rowFromEvent, rowMoves, STATIC_ROWS } from "./calendar";
export { overlayConsensus, parseFf } from "./consensus";

/**
 * The calendar with live inputs: Phoenix's earnings dates (overrides applied)
 * and this week's consensus. Either input failing degrades to the static rows.
 */
export async function liveCalendar(q: Omit<CalendarOptions, "markets"> = {}): Promise<CalendarRow[]> {
  const [markets, ff] = await Promise.all([getMarkets().catch(() => null), consensusSource().week()]);
  const rows = calendar({ ...q, ...(markets ? { markets: markets.values() } : {}) });
  return ff.length ? overlayConsensus(rows, ff) : rows;
}
