"use client";

import { useSyncExternalStore } from "react";

const noop = () => () => {};
let tz: string | null = null;
const localZone = () => (tz ??= Intl.DateTimeFormat().resolvedOptions().timeZone);
let fmt: Intl.DateTimeFormat | null = null;

/**
 * An event time in the reader's own time zone, next to the ET time the
 * server rendered. The server has no idea where the reader is, so it renders
 * nothing and the client fills it in after hydration (no mismatch). Readers
 * already in New York see nothing extra. One shared formatter, no timers.
 */
export function LocalTime({ at, className }: { at: number; className?: string }) {
  const zone = useSyncExternalStore(noop, localZone, () => null);
  if (!zone || zone === "America/New_York") return null;
  fmt ??= new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  return <span className={className}>{fmt.format(at)}</span>;
}
