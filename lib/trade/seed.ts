/**
 * Everything a Neutralize ticket needs, computed once on the server and sent
 * to the browser as plain JSON. The browser then reprices tickets locally on
 * every control change (no round trips) and only calls the server to build
 * and simulate a transaction.
 */
import { modelFor } from "@/lib/odds";
import type { Account, EventDef, Position } from "@/lib/types";
import type { WindowModel } from "./odds";
import type { TicketContext } from "./plays";
import type { BookLevel, Orderbook } from "./types";

export interface TicketSeed {
  authority: string;
  /** True for the demo book: tickets price, nothing can be signed. */
  demo: boolean;
  position: TicketContext["position"] & { entryPrice: number; leverage: number; unrealizedPnl: number };
  /** Route key for this position: `${symbol}-${subaccountIndex}`. */
  key: string;
  takerFee: number;
  event: { id: string; title: string; short: string; releaseAt: number; kind: EventDef["kind"] };
  model: WindowModel;
  book: Pick<Orderbook, "bids" | "asks" | "mid" | "asOf"> | null;
  builderFeeBps: number;
  flightRouted: boolean;
  defaultSlippageBps: number;
  maxSlippageBps: number;
  solUsd: number;
  /** USDC the cross account can spare for Shield (equity − initial margin), 0 when none. */
  crossFreeCollateral: number;
}

export function positionKey(p: Pick<Position, "symbol" | "subaccountIndex">): string {
  return `${p.symbol}-${p.subaccountIndex}`;
}

/** Route key from a lib Position id (`authority:pdaIndex:subaccount:symbol`). */
export function keyFromPositionId(id: string): string | null {
  const parts = id.split(":");
  if (parts.length < 4) return null;
  const symbol = parts.slice(3).join(":");
  const sub = Number(parts[2]);
  return symbol && Number.isInteger(sub) ? `${symbol}-${sub}` : null;
}

export function findPosition(account: Account, key: string): Position | undefined {
  // Route params arrive decoded already; a stray "%" would make decodeURIComponent throw, so keep the raw key then.
  let k: string;
  try {
    k = decodeURIComponent(key).toUpperCase();
  } catch {
    k = key.toUpperCase();
  }
  return account.positions.find((p) => positionKey(p).toUpperCase() === k);
}

/** Free cross collateral: equity above initial margin, i.e. what can move out without breaching IM. */
export function crossFree(account: Pick<Account, "cross">): number {
  const c = account.cross;
  if (!c) return 0;
  return Math.max(0, c.equity - c.initialMargin);
}

/** Keep the book small on the wire: 40 levels a side covers any ticket size we price. */
export function trimBook(book: Orderbook | null, levels = 40): TicketSeed["book"] {
  if (!book) return null;
  const cut = (xs: BookLevel[]) => xs.slice(0, levels);
  return { bids: cut(book.bids), asks: cut(book.asks), mid: book.mid, asOf: book.asOf };
}

export function toTicketSeed(args: {
  account: Account;
  position: Position;
  event: EventDef;
  takerFee: number;
  book: Orderbook | null;
  builderFeeBps: number;
  flightRouted: boolean;
  defaultSlippageBps: number;
  maxSlippageBps: number;
  solUsd: number;
  demo: boolean;
}): TicketSeed {
  const { account, position: p, event } = args;
  const m = modelFor(p, event);
  return {
    authority: account.authority,
    demo: args.demo,
    key: positionKey(p),
    position: {
      id: p.id,
      symbol: p.symbol,
      side: p.side,
      size: p.size,
      markPrice: p.markPrice,
      notional: p.notional,
      collateral: p.collateral,
      maintenanceRate: p.maintenanceRate,
      otherMaintenanceMargin: p.otherMaintenanceMargin,
      marginMode: p.marginMode,
      subaccountIndex: p.subaccountIndex,
      entryPrice: p.entryPrice,
      leverage: p.leverage,
      unrealizedPnl: p.unrealizedPnl,
    },
    takerFee: args.takerFee,
    event: { id: event.id, title: event.title, short: event.short, releaseAt: event.releaseAt, kind: event.kind },
    model: {
      annualVol: m.annualVol,
      jumpSd: m.jumpSd,
      windowMinutes: m.window.minutes,
      releaseOffsetMinutes: m.window.releaseAt,
      tailDf: m.tailDf,
    },
    book: trimBook(args.book),
    builderFeeBps: args.builderFeeBps,
    flightRouted: args.flightRouted,
    defaultSlippageBps: args.defaultSlippageBps,
    maxSlippageBps: args.maxSlippageBps,
    solUsd: args.solUsd,
    crossFreeCollateral: crossFree(account),
  };
}

/** Rehydrate a seed into the TicketContext the play functions take. */
export function contextOf(seed: TicketSeed): TicketContext {
  return {
    position: seed.position,
    market: { takerFee: seed.takerFee },
    event: seed.event,
    model: seed.model,
    book: seed.book,
    builderFeeBps: seed.builderFeeBps,
    solUsd: seed.solUsd,
    crossFreeCollateral: seed.crossFreeCollateral,
  };
}
