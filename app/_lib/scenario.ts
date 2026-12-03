import { equityAfterMove, liqDistance as libLiqDistance, maintenanceAfterMove, type MarginState } from "@/lib/odds";
import type { Outcome, Position, ScenarioRow } from "./model";

type MarginInput = Pick<Position, "side" | "notional" | "collateral" | "maintenanceRate"> & Partial<Pick<Position, "otherMaintenanceMargin">>;

function stateOf(p: MarginInput): MarginState {
  return {
    side: p.side,
    notional: p.notional,
    equity: p.collateral,
    maintenanceRate: p.maintenanceRate,
    otherMaintenanceMargin: p.otherMaintenanceMargin ?? 0,
  };
}

/**
 * Margin left after an instantaneous move x on this position alone, using the
 * engine's own margin math (so cross-margin books include the maintenance of
 * the other positions sharing the collateral).
 */
export function marginAfterMove(p: MarginInput, x: number) {
  const s = stateOf(p);
  const equity = equityAfterMove(s, x);
  const maint = maintenanceAfterMove(s, x);
  const bufferNow = s.equity - maintenanceAfterMove(s, 0);
  const left = equity - maint;
  return {
    pnl: equity - s.equity,
    marginLeft: Math.max(0, left),
    marginLeftPct: bufferNow > 0 ? Math.max(0, left) / bufferNow : 0,
    liquidated: left <= 0,
  };
}

export function liqDistance(p: MarginInput): number {
  return libLiqDistance(stateOf(p));
}

/** One row per outcome, sorted worst-first for this position. */
export function scenarioRows(p: Position, outcomes: Outcome[]): ScenarioRow[] {
  const dir = p.side === "long" ? 1 : -1;
  const rows: ScenarioRow[] = outcomes.map((o) => ({ outcome: o.label, prob: o.prob, move: o.move, ...marginAfterMove(p, o.move) }));
  rows.sort((a, b) => dir * a.move - dir * b.move);
  return rows;
}
