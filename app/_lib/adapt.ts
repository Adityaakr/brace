/**
 * Shared domain types (lib/types) → UI view model. Odds come from the real
 * engine (lib/odds), so the demo book, live wallets and OG images all show
 * the same numbers the receipts will later score.
 */
import { classifySymbol } from "@/config/models";
import { eventMoves } from "@/lib/events";
import { computeLiqOdds, liqDistance, liquidationPrice, marginStateOf } from "@/lib/odds";
import type { Account, AssetClass, EventDef, LiqOdds, Position as LibPosition } from "@/lib/types";
import { toSlateEvent } from "./events";
import type { EventExposure, Position, PositionOdds, Wallet } from "./model";

export const MODEL_TEXT =
  "Lognormal diffusion at the asset's annual vol plus one jump at the release; probability of touching the liquidation level (not finishing past it)";

export function toPositionOdds(o: LiqOdds, p: Pick<LibPosition, "symbol" | "side">): PositionOdds {
  return {
    market: p.symbol,
    side: p.side,
    withEvent: o.withEvent,
    quiet: o.quiet,
    multiple: o.multiple,
    crossLabel: o.crossMarginLabel ?? undefined,
    inputs: {
      vol: o.inputs.annualVol,
      volSource: o.inputs.volSource,
      jumpSd: o.inputs.jumpSd,
      windowMinutes: o.inputs.windowMinutes,
      releaseOffsetMinutes: o.inputs.releaseOffsetMinutes,
      liqDistance: o.distance,
      method: o.inputs.method,
      paths: o.inputs.paths,
      model: MODEL_TEXT,
    },
  };
}

/** Liquidation distance/price are the same for every event, so any one quote fixes them. */
export function toViewPosition(p: LibPosition, quote: LiqOdds | undefined): Position {
  const distance = quote?.distance ?? liqDistance(marginStateOf(p));
  return {
    id: p.id,
    market: p.symbol,
    side: p.side,
    size: p.size,
    entryPrice: p.entryPrice,
    markPrice: p.markPrice,
    notional: p.notional,
    collateral: p.collateral,
    leverage: p.leverage,
    liqPrice: quote?.liquidationPrice ?? liquidationPrice(p.markPrice, p.side, distance),
    liqDistance: distance,
    marginMode: p.marginMode,
    maintenanceRate: p.maintenanceRate,
    otherMaintenanceMargin: p.otherMaintenanceMargin,
    unrealizedPnl: p.unrealizedPnl,
  };
}

/**
 * One pass over positions × events. The engine is closed-form (~0.15 ms per
 * pair), so even a 14-position cross book across the slate is a few ms of
 * CPU. Pairs an event can't move (earnings on another symbol, an asset class
 * the release doesn't touch) are skipped, not quoted as zero.
 */
export function buildWalletView(
  account: Account,
  events: EventDef[],
  meta: { label?: string; source: Wallet["source"]; assetClassOf?: (symbol: string) => AssetClass },
) {
  const classOf = meta.assetClassOf ?? ((s: string) => classifySymbol(s));
  const symbols = account.positions.map((p) => p.symbol);
  const positions = account.positions.map((p) => {
    // Distance and liq price don't depend on the event: quote against the first one that moves it.
    const def = events.find((e) => eventMoves(e, p, classOf(p.symbol)));
    return toViewPosition(p, def ? computeLiqOdds(p, def, { assetClass: classOf(p.symbol) }) : undefined);
  });
  const exposures: EventExposure[] = events.map((def) => {
    const odds = account.positions
      .filter((p) => eventMoves(def, p, classOf(p.symbol)))
      .map((p) => toPositionOdds(computeLiqOdds(p, def, { assetClass: classOf(p.symbol) }), p))
      .sort((a, b) => b.withEvent - a.withEvent);
    const maxOdds = odds[0]?.withEvent ?? 0;
    return { event: toSlateEvent(def, symbols), odds, maxOdds, status: odds.length ? "exposed" : "clear" };
  });
  const cross = account.positions.some((p) => p.marginMode === "cross");
  const isolated = account.positions.some((p) => p.marginMode === "isolated");
  const wallet: Wallet = {
    address: account.authority,
    label: meta.label,
    equity: account.totalEquity,
    collateral: account.totalEquity,
    marginMode: cross && isolated ? "mixed" : cross ? "cross" : "isolated",
    positions,
    fetchedAt: new Date(account.fetchedAt).toISOString(),
    source: meta.source,
  };
  return { wallet, exposures };
}
