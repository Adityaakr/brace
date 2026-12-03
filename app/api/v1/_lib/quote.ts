/**
 * Pure quoting helpers behind the public API, kept out of the route files so
 * they are unit-testable without a server.
 */
import { classifySymbol, jumpMixture, RELEASE_OFFSET_MINUTES, WINDOW_MINUTES } from "@/config/models";
import { eventMoves, eventWindow } from "@/lib/events";
import { computeLiqOdds, distanceForOdds, isolatedDistance, liquidationPrice, maintenanceRateFor, modelFor } from "@/lib/odds";
import type { Account, EventDef, LiqOdds, Market, ModelInputs, Position, Side } from "@/lib/types";
import { r } from "./http";

export function wireInputs(i: ModelInputs): ModelInputs {
  return { ...i, annualVol: r(i.annualVol, 6), jumpSd: r(i.jumpSd, 6) };
}

export function wireOdds(o: LiqOdds) {
  return {
    eventId: o.eventId,
    positionId: o.positionId,
    withEvent: r(o.withEvent, 8),
    quiet: r(o.quiet, 10),
    multiple: r(o.multiple, 2),
    distance: r(o.distance, 6),
    liquidationPrice: r(o.liquidationPrice, 6),
    crossMarginLabel: o.crossMarginLabel,
    inputs: wireInputs(o.inputs),
  };
}

export function wireEvent(e: EventDef) {
  const w = eventWindow(e, WINDOW_MINUTES, RELEASE_OFFSET_MINUTES);
  return {
    id: e.id,
    kind: e.kind,
    title: e.title,
    short: e.short,
    releaseAt: new Date(e.releaseAt).toISOString(),
    windowStart: new Date(w.start).toISOString(),
    windowEnd: new Date(w.end).toISOString(),
    source: e.source,
    moves: e.moves,
    symbol: e.symbol ?? null,
    note: e.note ?? null,
  };
}

export function wirePosition(p: Position) {
  return {
    id: p.id,
    symbol: p.symbol,
    side: p.side,
    size: r(p.size, 9),
    entryPrice: r(p.entryPrice, 6),
    markPrice: r(p.markPrice, 6),
    notional: r(p.notional, 2),
    leverage: r(p.leverage, 3),
    marginMode: p.marginMode,
    subaccountIndex: p.subaccountIndex,
    collateral: r(p.collateral, 2),
    unrealizedPnl: r(p.unrealizedPnl, 2),
    maintenanceRate: r(p.maintenanceRate, 6),
    phoenixLiquidationPrice: p.phoenixLiquidationPrice,
  };
}

/** Every (event, position) pair the event moves, priced. */
export function quoteAccount(account: Account, events: EventDef[]) {
  const odds: ReturnType<typeof wireOdds>[] = [];
  for (const e of events) {
    for (const p of account.positions) {
      if (!eventMoves(e, p, classifySymbol(p.symbol))) continue;
      odds.push(wireOdds(computeLiqOdds(p, e)));
    }
  }
  return odds;
}

export interface WhatIf {
  symbol: string;
  side: Side;
  leverage: number;
  /** Optional mark price, only to report a liquidation price. */
  price?: number;
  /** Optional notional, to pick the leverage tier. */
  notional?: number;
}

/** Leverage at which an isolated position's distance equals `d`. */
export function leverageForDistance(d: number, side: Side, m: number): number {
  const cOverN = side === "long" ? d * (1 - m) + m : d * (1 + m) + m;
  return 1 / cOverN;
}

/**
 * Odds for a hypothetical isolated position: no wallet needed. Also answers
 * "what is the highest leverage that keeps liq odds under 1% / 5% through
 * this event?".
 */
export function quoteWhatIf(q: WhatIf, market: Pick<Market, "tiers" | "maintenanceFactor" | "assetClass"> | null, event: EventDef) {
  const sizeBase = q.notional && q.price ? q.notional / q.price : 0;
  const m = market ? maintenanceRateFor(market, sizeBase) : 0.02;
  const maxLeverage = market?.tiers[0]?.maxLeverage ?? null;
  const notional = q.notional ?? 10_000;
  const price = q.price ?? 100;
  const position: Position = {
    id: `whatif:${q.symbol}:${q.side}:${q.leverage}`,
    symbol: q.symbol,
    side: q.side,
    size: notional / price,
    entryPrice: price,
    markPrice: price,
    notional,
    marginMode: "isolated",
    subaccountIndex: 1,
    collateral: notional / q.leverage,
    unrealizedPnl: 0,
    maintenanceRate: m,
    otherMaintenanceMargin: 0,
    phoenixLiquidationPrice: null,
    leverage: q.leverage,
  };
  const opts = { assetClass: market?.assetClass };
  const odds = computeLiqOdds(position, event, opts);
  const { model, window } = modelFor(position, event, opts);
  const safe = [0.01, 0.05].map((target) => {
    const d = distanceForOdds(target, q.side, model, window);
    const lev = leverageForDistance(d, q.side, m);
    return { target, distance: r(d, 6), maxLeverage: r(maxLeverage ? Math.min(lev, maxLeverage) : lev, 2) };
  });
  const shock = computeLiqOdds(position, event, { ...opts, shock: true });
  return {
    symbol: q.symbol,
    side: q.side,
    leverage: q.leverage,
    maintenanceRate: m,
    marketMaxLeverage: maxLeverage,
    distance: r(isolatedDistance(q.side, 1 / q.leverage, m), 6),
    liquidationPrice: q.price ? r(liquidationPrice(q.price, q.side, odds.distance), 6) : null,
    withEvent: r(odds.withEvent, 8),
    quiet: r(odds.quiet, 10),
    multiple: r(odds.multiple, 2),
    shockScenario: {
      withEvent: r(shock.withEvent, 8),
      jump: jumpMixture(shock.inputs.jumpSd, true).map((c) => ({ ...c, sd: r(c.sd, 6) })),
    },
    safeLeverage: safe,
    inputs: wireInputs(odds.inputs),
  };
}
