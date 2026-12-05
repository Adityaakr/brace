/**
 * The releases the receipts loop snapshots, commits and settles: the macro
 * slate plus judging week's other dated prints (Dec 8 trade balance, Dec 15
 * PPI). Their dates come from the official calendar rows, so there is one
 * source; their engine kind is "other" (the model has no PPI or trade jump
 * yet) and they move what the calendar says they move.
 *
 * Kept apart from lib/events so the app-wide slate (pages, alerts, tickets)
 * does not change; receipt pages still resolve them through `receiptEvent`.
 */
import { STATIC_ROWS } from "@/lib/calendar/calendar";
import { MACRO_EVENTS } from "@/lib/events";
import type { EventDef } from "@/lib/types";

export const RECEIPT_EXTRA_IDS = ["trade-2026-12-08", "ppi-2026-12-15"] as const;

export const RECEIPT_EXTRAS: EventDef[] = RECEIPT_EXTRA_IDS.flatMap((id) => {
  if (MACRO_EVENTS.some((e) => e.id === id)) return [];
  const r = STATIC_ROWS.find((x) => x.id === id);
  if (!r || !r.timeKnown || !r.moves.classes.length) return [];
  return [{ id: r.id, kind: "other", title: r.title, short: r.short, releaseAt: r.at, sourceZone: "America/New_York", source: r.source, moves: r.moves.classes, note: r.note }];
});

export const RECEIPT_EVENTS: EventDef[] = [...MACRO_EVENTS, ...RECEIPT_EXTRAS].sort((a, b) => a.releaseAt - b.releaseAt);

export function receiptEvent(id: string): EventDef | undefined {
  return RECEIPT_EVENTS.find((e) => e.id === id);
}
