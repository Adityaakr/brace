import type { Outcome, Position, ScenarioRow } from "./model";

/**
 * Margin left after an instantaneous move x (signed fraction of mark):
 *   equity'      = C + dir·N·x
 *   maintenance' = m·N·(1 + x)
 * Liquidation is equity' <= maintenance', which reproduces the brief's
 * distance formulas: long 1 − (1 − C/N)/(1 − m), short (1 + C/N)/(1 + m) − 1.
 */
export function marginAfterMove(p: Pick<Position, "side" | "notional" | "collateral" | "maintenanceRate">, x: number) {
  const dir = p.side === "long" ? 1 : -1;
  const pnl = dir * p.notional * x;
  const equity = p.collateral + pnl;
  const maint = p.maintenanceRate * p.notional * (1 + x);
  const bufferNow = p.collateral - p.maintenanceRate * p.notional;
  const left = equity - maint;
  return {
    pnl,
    marginLeft: Math.max(0, left),
    marginLeftPct: bufferNow > 0 ? Math.max(0, left) / bufferNow : 0,
    liquidated: left <= 0,
  };
}

export function liqDistance(p: Pick<Position, "side" | "notional" | "collateral" | "maintenanceRate">): number {
  const cn = p.collateral / p.notional;
  const m = p.maintenanceRate;
  return p.side === "long" ? 1 - (1 - cn) / (1 - m) : (1 + cn) / (1 + m) - 1;
}

/** One row per outcome, sorted worst-first for this position. */
export function scenarioRows(p: Position, outcomes: Outcome[]): ScenarioRow[] {
  const dir = p.side === "long" ? 1 : -1;
  const rows: ScenarioRow[] = outcomes.map((o) => {
    const r = marginAfterMove(p, o.move);
    return { outcome: o.label, prob: o.prob, move: o.move, ...r };
  });
  rows.sort((a, b) => dir * a.move - dir * b.move);
  return rows;
}
