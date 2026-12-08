/**
 * Brace's server copy of one wallet's raw Phoenix trader state: the second
 * source the portfolio's browser read falls back to when the trader's own
 * browser cannot reach Phoenix (a throttled or blocked IP, a CORS change, a
 * flaky network). Same body Phoenix sends, so the browser parses it exactly
 * as it parses its own read.
 *
 * Reads are cached for a few seconds per wallet, so many tabs cost one
 * Phoenix call; when Phoenix fails, the last good body read in the past five
 * minutes is served and flagged `stale` with its real `fetchedAt`. Nothing
 * is ever invented: no copy means an error.
 */
import { PHOENIX_API, type RawTraderState } from "@/lib/phoenix/api";
import { isTraderState } from "@/lib/phoenix/parse";
import { fetchJson } from "@/lib/receipts/io";
// Type only: the terminal's account module is browser code (React stores).
import type { FallbackRead } from "@/lib/terminal/account";

export const FRESH_MS = 5_000;
export const MAX_STALE_MS = 5 * 60_000;
const MAX_WALLETS = 500;

export interface TraderStateCache {
  read(owner: string): Promise<FallbackRead | null>;
}

export function traderStateCache(
  fetchState: (owner: string) => Promise<unknown> = (owner) => fetchJson<unknown>(`${PHOENIX_API}/v1/trader/state/${owner}`, { timeoutMs: 6_000, retries: 1, priority: "high" }),
  clock: () => number = Date.now,
): TraderStateCache {
  const copies = new Map<string, { state: RawTraderState; at: number }>();
  const inflight = new Map<string, Promise<FallbackRead | null>>();

  const load = async (owner: string): Promise<FallbackRead | null> => {
    const kept = copies.get(owner);
    try {
      const body = await fetchState(owner);
      if (!isTraderState(body, owner)) throw new Error("not a trader state");
      const at = clock();
      copies.delete(owner);
      copies.set(owner, { state: body, at });
      if (copies.size > MAX_WALLETS) copies.delete(copies.keys().next().value as string);
      return { state: body, fetchedAt: at, stale: false };
    } catch {
      return kept && clock() - kept.at <= MAX_STALE_MS ? { state: kept.state, fetchedAt: kept.at, stale: true } : null;
    }
  };

  return {
    async read(owner) {
      const kept = copies.get(owner);
      if (kept && clock() - kept.at < FRESH_MS) return { state: kept.state, fetchedAt: kept.at, stale: false };
      let p = inflight.get(owner);
      if (!p) {
        p = load(owner).finally(() => inflight.delete(owner));
        inflight.set(owner, p);
      }
      return p;
    },
  };
}
