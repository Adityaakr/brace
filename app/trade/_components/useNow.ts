"use client";

import { useSyncExternalStore } from "react";

/*
 * One shared clock per period for the whole terminal: every countdown and
 * relative time subscribes to the same interval, which stops when nothing
 * listens or the tab is hidden.
 */
interface Clock {
  now: number;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval> | null;
}
const clocks = new Map<number, Clock>();

function clockFor(ms: number): Clock {
  let c = clocks.get(ms);
  if (!c) {
    c = { now: Date.now(), listeners: new Set(), timer: null };
    clocks.set(ms, c);
  }
  return c;
}

function start(c: Clock, ms: number) {
  if (c.timer || !c.listeners.size) return;
  if (typeof document !== "undefined" && document.hidden) return;
  c.now = Date.now();
  c.timer = setInterval(() => {
    c.now = Date.now();
    for (const l of c.listeners) l();
  }, ms);
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    for (const [ms, c] of clocks) {
      if (document.hidden) {
        if (c.timer) clearInterval(c.timer);
        c.timer = null;
      } else start(c, ms);
    }
  });
}

/** The render's server clock, so the hydration pass prints the same times the server did. */
let serverClock = 0;
export function primeServerNow(at: number) {
  serverClock = at;
}

export function useNow(ms = 1000, serverNow?: number): number {
  const c = clockFor(ms);
  return useSyncExternalStore(
    (l) => {
      c.listeners.add(l);
      start(c, ms);
      return () => {
        c.listeners.delete(l);
        if (!c.listeners.size && c.timer) {
          clearInterval(c.timer);
          c.timer = null;
        }
      };
    },
    () => c.now,
    () => serverNow ?? (serverClock || c.now),
  );
}
