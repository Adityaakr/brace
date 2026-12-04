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
  /** Stable per clock: a new function each render would make React resubscribe every render. */
  subscribe: (l: () => void) => () => void;
  get: () => number;
}
const clocks = new Map<number, Clock>();

function clockFor(ms: number): Clock {
  let c = clocks.get(ms);
  if (!c) {
    const clock: Clock = {
      now: Date.now(),
      listeners: new Set(),
      timer: null,
      subscribe: (l) => {
        clock.listeners.add(l);
        start(clock, ms);
        return () => {
          clock.listeners.delete(l);
          if (!clock.listeners.size && clock.timer) {
            clearInterval(clock.timer);
            clock.timer = null;
          }
        };
      },
      get: () => clock.now,
    };
    c = clock;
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
  return useSyncExternalStore(c.subscribe, c.get, () => serverNow ?? (serverClock || c.now));
}
