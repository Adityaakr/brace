import type { SlateEvent } from "./model";

export type Phase = "upcoming" | "live" | "done";

/** Where an event is relative to its 90-minute window. */
export function phaseOf(e: Pick<SlateEvent, "windowStart" | "windowEnd">, now: number): Phase {
  if (now >= new Date(e.windowEnd).getTime()) return "done";
  if (now >= new Date(e.windowStart).getTime()) return "live";
  return "upcoming";
}
