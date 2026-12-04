/**
 * Empty states for the proof pages before lib/receipts has published
 * anything: a receipt with no lines yet, a calibration with no scored
 * positions. Never sample numbers.
 */
import type { Calibration, Receipt, SlateEvent } from "./model";

/** A receipt before its snapshot: the event, no lines, nothing scored. */
export function emptyReceipt(event: SlateEvent): Receipt {
  return { event, state: "upcoming", realized: [], lines: [], summary: { positions: 0, expectedTouches: 0, touched: null, brier: null } };
}

export function emptyCalibration(events: SlateEvent[]): Calibration {
  return {
    events: events.map((e) => ({ slug: e.slug, title: e.title, at: e.at, positions: 0, brier: null, state: "upcoming" as const })),
    buckets: [],
    totalPositions: 0,
  };
}
