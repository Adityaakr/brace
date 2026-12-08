/**
 * Production wiring for the calibration loop: real Phoenix, Solana RPC,
 * Kalshi (only with KALSHI_PUBLIC_DISPLAY=1) and storage behind the injectable interfaces the loop is tested
 * with.
 */
import { classifySymbol } from "@/config/models";
import { kalshiPublicDisplay } from "@/lib/crowd/config";
import { eventMoves } from "@/lib/events";
import { computeLiqOdds } from "@/lib/odds";
import { readTradeConfig } from "@/lib/trade/config";
import { createRpc } from "@/lib/trade/server/rpc";
import type { EventDef } from "@/lib/types";

import { commitDepsFromEnv } from "./commit";
import { discoverActiveAuthorities } from "./discovery";
import { RECEIPT_EVENTS } from "./events";
import type { IoStats } from "./io";
import { marketOddsForRelease } from "./kalshi";
import { fetchAccountLite, fetchMarks } from "./phoenix-lite";
import { fetchCandles } from "./realized";
import { getStore, type Store } from "./store";
import type { TickDeps } from "./tick";

export { RECEIPT_EVENTS, receiptEvent } from "./events";

/**
 * Build the loop's dependencies. Mark prices are read once per run and
 * shared by every wallet fetch (one call instead of one per wallet).
 */
export function productionDeps(overrides: Partial<TickDeps> & { store?: Store } = {}): TickDeps {
  let marks: Promise<Map<string, number>> | null = null;
  const marksOnce = (stats: IoStats) => (marks ??= fetchMarks({ stats }));
  return {
    store: overrides.store ?? getStore(),
    now: () => Date.now(),
    events: () => RECEIPT_EVENTS,
    discover: (stats) => discoverActiveAuthorities({ stats }),
    fetchAccount: async (authority, stats) => fetchAccountLite(authority, await marksOnce(stats), { stats }),
    quote: (position, _account, event) =>
      eventMoves(event, position, classifySymbol(position.symbol)) ? computeLiqOdds(position, event) : null,
    // Receipts are public: Kalshi odds are frozen into them only with Kalshi's written consent (KALSHI_PUBLIC_DISPLAY=1).
    ...(kalshiPublicDisplay() ? { marketOdds: (event: EventDef, stats: IoStats) => marketOddsForRelease(event.kind, event.releaseAt, { stats }) } : {}),
    fetchCandles: (symbol, from, to, stats) => fetchCandles(symbol, from, to, { stats }),
    concurrency: 8,
    // Solana commitments of the frozen quotes, when BRACE_COMMIT_SECRET_KEY is set.
    commit: commitOnce(),
    ...overrides,
  };
}

function commitOnce() {
  const { rpcUrl } = readTradeConfig();
  return commitDepsFromEnv(createRpc(rpcUrl), rpcUrl);
}
