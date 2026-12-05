/**
 * Frame-batched external stores for the terminal.
 *
 * WebSocket frames mutate plain values; listeners are told at most once per
 * animation frame, so a burst of 20 mark ticks and two book snapshots costs
 * one React commit, not 22. Each slice (ticker, book, trades, account) is its
 * own store so a trade print never re-renders the order ticket.
 */
import { useSyncExternalStore } from "react";

export interface Slice<T> {
  get(): T;
  /** The value the slice was created with: what the server rendered, so what hydration must render. */
  initial(): T;
  set(next: T): void;
  update(fn: (cur: T) => T): void;
  subscribe(l: () => void): () => void;
  /** Number of notifications actually delivered (for perf tests). */
  flushes(): number;
}

type Scheduler = (cb: () => void) => void;

const raf: Scheduler =
  typeof requestAnimationFrame === "function"
    ? (cb) => {
        // rAF does not fire in a hidden tab; fall back so state stays current.
        if (typeof document !== "undefined" && document.visibilityState === "hidden") setTimeout(cb, 250);
        else requestAnimationFrame(cb);
      }
    : (cb) => setTimeout(cb, 16);

export function slice<T>(initial: T, schedule: Scheduler = raf): Slice<T> {
  let value = initial;
  let pending = false;
  let flushes = 0;
  const listeners = new Set<() => void>();
  const flush = () => {
    pending = false;
    flushes++;
    for (const l of listeners) l();
  };
  const notify = () => {
    if (pending || !listeners.size) return;
    pending = true;
    schedule(flush);
  };
  return {
    get: () => value,
    initial: () => initial,
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      notify();
    },
    update(fn) {
      this.set(fn(value));
    },
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    flushes: () => flushes,
  };
}

export function useSlice<T>(s: Slice<T>): T;
export function useSlice<T, U>(s: Slice<T>, select: (v: T) => U): U;
export function useSlice<T, U>(s: Slice<T>, select?: (v: T) => U): T | U {
  const get: () => T | U = select ? () => select(s.get()) : s.get;
  // Hydration reads the creation value: a boundary that streams in after the feed's first frame, or
  // after another component's effect set a shared slice (the ticket's intent), must still match the
  // server's HTML (React #418); React re-renders with the live value right after.
  const seed: () => T | U = select ? () => select(s.initial()) : s.initial;
  return useSyncExternalStore<T | U>(s.subscribe, get, seed);
}
