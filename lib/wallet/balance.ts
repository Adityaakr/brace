"use client";

/**
 * The connected wallet's balances (SOL and USDC in the wallet, Phoenix
 * equity) as a small cache shared by the header, the account menu and the
 * signer's fee check. One read per wallet at a time, from
 * `/api/v1/balances/{address}` (CDN-cached 10 s), refreshed while a header is
 * on screen and the tab is visible.
 */
import { useEffect, useSyncExternalStore } from "react";

export interface Balances {
  sol: number | null;
  usdc: number | null;
  phoenix: { hasAccount: boolean; equity: number; positions: number } | null;
}

interface Entry {
  value: Balances | null;
  /** When `value` was read (ms), 0 before the first answer. */
  at: number;
  loading: boolean;
  failed: boolean;
}

const EMPTY: Entry = { value: null, at: 0, loading: false, failed: false };
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

function put(address: string, e: Entry) {
  cache.set(address, e);
  for (const l of listeners) l();
}

/** Read (or re-read) one wallet's balances. Concurrent calls share one request. */
export function refreshBalances(address: string, opts: { maxAgeMs?: number } = {}): Promise<void> {
  const have = cache.get(address);
  if (have && opts.maxAgeMs !== undefined && Date.now() - have.at < opts.maxAgeMs) return Promise.resolve();
  const running = inflight.get(address);
  if (running) return running;
  put(address, { ...(have ?? EMPTY), loading: true });
  const p = fetch(`/api/v1/balances/${encodeURIComponent(address)}`, { cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<Balances>) : null))
    .then((j) => {
      const prev = cache.get(address) ?? EMPTY;
      put(address, j ? { value: { sol: j.sol, usdc: j.usdc, phoenix: j.phoenix }, at: Date.now(), loading: false, failed: false } : { ...prev, loading: false, failed: true });
    })
    .catch(() => put(address, { ...(cache.get(address) ?? EMPTY), loading: false, failed: true }))
    .finally(() => inflight.delete(address));
  inflight.set(address, p);
  return p;
}

/** SOL in the wallet if read in the last `maxAgeMs` (default two minutes), else null. */
export function knownSol(address: string, maxAgeMs = 120_000): number | null {
  const e = cache.get(address);
  if (!e?.value || e.value.sol === null || Date.now() - e.at > maxAgeMs) return null;
  return e.value.sol;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/**
 * Balances for `address`, read on mount and every `pollMs` while the tab is
 * visible (pass 0 to read once). Returns the cache entry: `value` stays on
 * screen while a refresh runs, so nothing jumps.
 */
export function useBalances(address: string | null, pollMs = 45_000): Entry {
  const entry = useSyncExternalStore(
    subscribe,
    () => (address ? (cache.get(address) ?? EMPTY) : EMPTY),
    () => EMPTY,
  );
  useEffect(() => {
    if (!address) return;
    void refreshBalances(address, { maxAgeMs: 10_000 });
    if (!pollMs) return;
    const tick = () => {
      if (document.visibilityState === "visible") void refreshBalances(address, { maxAgeMs: pollMs / 2 });
    };
    const id = window.setInterval(tick, pollMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [address, pollMs]);
  return entry;
}
