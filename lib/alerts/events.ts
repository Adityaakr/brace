/**
 * Which releases alerts can fire for, worked out from static data only, so
 * the minute job knows whether anything is due without touching storage or
 * the network.
 *
 *  - Every rule hears about the liq-odds slate's macro releases and every
 *    other high-impact calendar row (BoE, ECB, BoJ, PCE...).
 *  - A rule made from one event's "Alert me before it" also hears about that
 *    event when it is medium impact (PPI, retail sales, an unlock).
 */
import { calendar, type Impact } from "@/lib/calendar";
import { defForRow } from "@/lib/calendar/engine";
import { MACRO_EVENTS } from "@/lib/events";
import type { EventDef } from "@/lib/types";

export interface AlertEvents {
  events: EventDef[];
  /** Event ids every rule (not only an event-specific one) alerts on. */
  broad: Set<string>;
}

const DAY = 86_400_000;

/** Releases from `now` - 1 day to `now` + 21 days, macro slate first, deduplicated by id. */
export function alertEvents(now: number, minImpact: Impact = "medium"): AlertEvents {
  const byId = new Map<string, EventDef>();
  const broad = new Set<string>();
  for (const e of MACRO_EVENTS) {
    if (e.releaseAt < now - DAY || e.releaseAt > now + 21 * DAY) continue;
    byId.set(e.id, e);
    broad.add(e.id);
  }
  for (const row of calendar({ now, from: now - DAY, to: now + 21 * DAY, minImpact })) {
    if (!row.timeKnown || row.category === "hours" || row.category === "sports") continue;
    const e = defForRow(row);
    if (!byId.has(e.id)) byId.set(e.id, e);
    if (row.impact === "high") broad.add(e.id);
  }
  return { events: [...byId.values()].sort((a, b) => a.releaseAt - b.releaseAt), broad };
}
