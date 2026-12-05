/**
 * Pure quoting helpers behind the public API, kept out of the route files so
 * they are unit-testable without a server.
 */
import { classifySymbol, jumpMixture, MODEL_VERSION, RELEASE_OFFSET_MINUTES, WINDOW_MINUTES } from "@/config/models";
import { CROWD_MISS_LABEL, crowdLiqOdds, disagrees, type CrowdLiq, type Ladder } from "@/lib/crowd/implied";
import { eventMoves, eventWindow } from "@/lib/events";
import { computeLiqOdds, distanceForOdds, holdForDistance, isolatedDistance, liquidationPrice, maintenanceRateFor, modelFor, type HoldRelease } from "@/lib/odds";
import { distanceForTarget, leverageForDistance } from "@/lib/odds/solve";
import type { VolChoice } from "@/lib/phoenix/vol";
import { bandOf } from "@/lib/terminal/risk";
import type { Account, EventDef, LiqOdds, Market, ModelInputs, Position, Side } from "@/lib/types";
import { BAND_LABEL } from "../../../_lib/format";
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


/** What the v2 answer needs beyond the position: the clock, the releases on the way, live vol and the crowd. */
export interface QuoteContext {
  now: number;
  /** Releases that move this market, any order (the target event included). */
  releases: readonly HoldRelease[];
  vol: VolChoice;
  /** Crowd touch ladders on this market's underlying. */
  ladders: readonly Ladder[];
  /** Current mark, for the crowd's strikes (null: no crowd). */
  spot: number | null;
}

/** Hold-odds targets for "size by risk": the largest leverage whose odds through the hold stay under each. */
export const HOLD_TARGETS = [0.01, 0.05, 0.1] as const;

export function wireCrowd(c: CrowdLiq) {
  return {
    venue: c.venue,
    venueLabel: c.venueLabel,
    market: c.market,
    url: c.url,
    probability: r(c.probability, 6),
    volume: c.volume === null ? null : Math.round(c.volume),
    asOf: new Date(c.asOf).toISOString(),
    closesAt: new Date(c.closesAt).toISOString(),
    impliedVol: r(c.impliedVol, 4),
    nearest: c.nearest,
    strikesUsed: c.strikesUsed,
  };
}

/**
 * Odds for a hypothetical isolated position: no wallet needed. Also answers
 * "what is the highest leverage that keeps liq odds under 1% / 5% through
 * this event?". With a context it adds the v2 answer: hold-through odds from
 * now to the end of the window (the headline), the release window, the quiet
 * window, the crowd's odds and whether they disagree.
 */
export function quoteWhatIf(q: WhatIf, market: Pick<Market, "tiers" | "maintenanceFactor" | "assetClass"> | null, event: EventDef, ctx?: QuoteContext) {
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
  const opts = { assetClass: market?.assetClass, ...(ctx ? { annualVol: ctx.vol.annualVol, volSource: ctx.vol.volSource, vol: ctx.vol.vol } : {}) };
  const odds = computeLiqOdds(position, event, opts);
  const { model, window } = modelFor(position, event, opts);
  const safe = [0.01, 0.05].map((target) => {
    const d = distanceForOdds(target, q.side, model, window);
    const lev = leverageForDistance(d, q.side, m);
    return { target, distance: r(d, 6), maxLeverage: r(maxLeverage ? Math.min(lev, maxLeverage) : lev, 2) };
  });
  const shock = computeLiqOdds(position, event, { ...opts, shock: true });
  const v2 = ctx ? holdAnswer(q, market, event, ctx, odds, m, maxLeverage) : null;
  return {
    ...(v2 ?? {}),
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
    modelVersion: MODEL_VERSION,
  };
}

function holdAnswer(
  q: WhatIf,
  market: Pick<Market, "tiers" | "maintenanceFactor" | "assetClass"> | null,
  event: EventDef,
  ctx: QuoteContext,
  odds: LiqOdds,
  m: number,
  maxLeverage: number | null,
) {
  const assetClass = market?.assetClass ?? classifySymbol(q.symbol);
  const target: HoldRelease = { id: event.id, releaseAt: event.releaseAt, kind: event.kind, symbol: event.symbol };
  const hold = (d: number) => holdForDistance(d, q.side, q.symbol, assetClass, ctx.vol.annualVol, target, ctx.releases, ctx.now);
  const h = hold(odds.distance);
  const crowd = ctx.spot ? crowdLiqOdds(ctx.ladders, { side: q.side, distance: odds.distance, spot: ctx.spot, until: h.to, now: ctx.now }) : null;
  const band = bandOf(h.touch);
  const holdSafe = HOLD_TARGETS.map((t) => {
    const d = distanceForTarget(t, (x) => hold(x).touch);
    const lev = leverageForDistance(d, q.side, m);
    return { target: t, distance: r(d, 6), maxLeverage: r(Math.max(1, maxLeverage ? Math.min(lev, maxLeverage) : lev), 2) };
  });
  return {
    holdThrough: r(h.touch, 6),
    window: r(odds.withEvent, 8),
    releaseAdds: r(Math.max(0, odds.withEvent - odds.quiet), 8),
    hold: {
      from: new Date(h.from).toISOString(),
      to: new Date(h.to).toISOString(),
      hours: r((h.to - h.from) / 3_600_000, 2),
      releases: h.releases,
      method: "monte-carlo" as const,
      paths: h.paths,
      seed: h.seed,
      stderr: r(h.stderr, 6),
    },
    crowd: crowd?.ok ? wireCrowd(crowd.crowd) : null,
    crowdNote: crowd && !crowd.ok ? CROWD_MISS_LABEL[crowd.reason] : ctx.spot ? null : "No live mark for this market",
    disagreement: crowd?.ok ? disagrees(h.touch, crowd.crowd.probability) : null,
    risk: { band, label: BAND_LABEL[band], basis: "holdThrough" as const },
    holdSafeLeverage: holdSafe,
  };
}

export { leverageForDistance };
