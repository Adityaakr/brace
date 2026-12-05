/**
 * Liq odds for a hypothetical isolated position, for the assistant's
 * liq_odds tool: the same engine and margin tiers the Markets board uses
 * (lib/phoenix eventRiskFor), at any leverage rather than the board's
 * 5x/10x/20x/max. Pure; ~0.2 ms.
 */
import { classifySymbol } from "@/config/models";
import { eventTouch, isolatedDistance, maintenanceRateFor, modelFor, quietTouch } from "@/lib/odds";
import type { AssetClass, EventDef, Side, Tier } from "@/lib/types";
import type { HypoOdds } from "./tools";

export interface MarginSpec {
  symbol: string;
  assetClass?: AssetClass;
  tiers: Tier[];
  maintenanceFactor: number;
}

export function hypotheticalOdds(m: MarginSpec, side: Side, leverage: number, event: EventDef | null): HypoOdds {
  const maxLev = m.tiers[0]?.maxLeverage ?? 20;
  const used = Math.max(1, Math.min(leverage, maxLev));
  const mRate = maintenanceRateFor(m, 0) || 0.5 / maxLev;
  const distance = isolatedDistance(side, 1 / used, mRate);
  const assetClass = m.assetClass ?? classifySymbol(m.symbol);
  const { model, window, annualVol, jumpSd } = modelFor({ symbol: m.symbol }, event, { assetClass });
  const quiet = quietTouch(distance, side, annualVol, window.minutes);
  return {
    symbol: m.symbol,
    side,
    leverage,
    usedLeverage: used,
    maintenanceRate: mRate,
    distance,
    withEvent: event ? eventTouch(distance, side, model, window) : quiet,
    quiet,
    event: event ? { id: event.id, title: event.title, at: event.releaseAt } : null,
    inputs: { annualVol, jumpSd, windowMinutes: window.minutes },
  };
}
