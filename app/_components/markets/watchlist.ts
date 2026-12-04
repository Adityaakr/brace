"use client";

import { useSyncExternalStore } from "react";

/**
 * The watchlist: starred market symbols, kept on this device (localStorage),
 * shared by the markets table, search and the trade terminal. Tabs stay in
 * sync through the storage event.
 */
const KEY = "brace.watch";
const EVENT = "brace:watch";
const EMPTY: string[] = [];
let cache: { raw: string | null; list: string[] } = { raw: null, list: EMPTY };

function read(): string[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return EMPTY;
  }
  if (raw === cache.raw) return cache.list;
  let list = EMPTY;
  try {
    const v = raw ? JSON.parse(raw) : [];
    list = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 200) : EMPTY;
  } catch {
    list = EMPTY;
  }
  cache = { raw, list };
  return list;
}

function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(EVENT, cb);
  };
}

export function useWatchlist(): string[] {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

export function toggleWatch(symbol: string): void {
  const cur = read();
  const next = cur.includes(symbol) ? cur.filter((s) => s !== symbol) : [...cur, symbol];
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new Event(EVENT));
}
