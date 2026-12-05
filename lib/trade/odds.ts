/**
 * Thin adapter from ticket math to the canonical odds engine (lib/odds), so a
 * ticket's "liq odds after" is computed exactly like every other number on
 * the screen. Pure and closed-form: cheap enough to rerun per slider tick.
 */
import { jumpMixture } from "@/config/models";
import { eventTouch, liqDistance, liquidationPrice, quietTouch } from "@/lib/odds";
import type { Side } from "@/lib/types";
import type { LiqGeometry, OddsPair } from "./types";

/** The event window a ticket is priced over (serialisable; built from lib/odds modelFor). */
export interface WindowModel {
  annualVol: number;
  jumpSd: number;
  windowMinutes: number;
  releaseOffsetMinutes: number;
  /** Fat-tail shock mixture for the release jump. */
  shock?: boolean;
  /** Student-t degrees of freedom of the diffusion (default TAIL_DF; 0 = Gaussian). */
  tailDf?: number;
}

export type TouchOddsFn = (side: Side, distance: number, model: WindowModel) => OddsPair;

export const touchOdds: TouchOddsFn = (side, distance, m) => {
  const window = { minutes: m.windowMinutes, releaseAt: m.releaseOffsetMinutes };
  return {
    withEvent: eventTouch(distance, side, { annualVol: m.annualVol, jump: jumpMixture(m.jumpSd, m.shock), tailDf: m.tailDf }, window),
    quiet: quietTouch(distance, side, m.annualVol, m.windowMinutes, m.tailDf),
  };
};

export function geometry(args: {
  side: Side;
  mark: number;
  notional: number;
  equity: number;
  maintenanceRate: number;
  otherMaintenanceMargin: number;
}): LiqGeometry {
  const distance = liqDistance({
    side: args.side,
    notional: args.notional,
    equity: args.equity,
    maintenanceRate: args.maintenanceRate,
    otherMaintenanceMargin: args.otherMaintenanceMargin,
  });
  return {
    distance,
    liquidationPrice: liquidationPrice(args.mark, args.side, distance),
    leverage: args.equity > 0 ? args.notional / args.equity : Infinity,
  };
}
