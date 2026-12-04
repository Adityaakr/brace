/**
 * Server-safe: builds the browser's first account state from the server's own
 * read. Imports types only, so server components can use it without pulling
 * the terminal's React stores.
 */
import type { Account } from "@/lib/types";
import type { TerminalAccount } from "./account";

/**
 * A terminal account from the server's parsed snapshot (lib/phoenix
 * getAccount), so a page can paint the account before the browser's own read.
 * Withdrawable is cross equity less initial margin, which is how Phoenix
 * computes `withdrawableQuoteCollateral`; orders, triggers and funding arrive
 * with the first browser read.
 */
export function seedFromAccount(a: Account): TerminalAccount {
  const c = a.cross;
  const equity = c?.equity ?? 0;
  const initialMargin = c?.initialMargin ?? 0;
  return {
    authority: a.authority,
    state: a.empty ? "missing" : "active",
    account: a,
    equity,
    available: Math.max(0, equity - initialMargin),
    withdrawable: Math.max(0, equity - initialMargin),
    initialMargin,
    maintenanceMargin: c?.maintenanceMargin ?? 0,
    unrealizedPnl: a.positions.filter((p) => p.marginMode === "cross").reduce((s, p) => s + p.unrealizedPnl, 0),
    riskTier: c?.riskTier ?? "safe",
    orders: [],
    triggers: {},
    funding: {},
    fetchedAt: a.fetchedAt,
  };
}
