import type { EventExposure, Position, PositionOdds } from "./model";
import { phaseOf } from "./phase";

export interface MatrixRow {
  p: Position;
  /** Odds per column, aligned with `events`; undefined where the event does not move this market. */
  cells: (PositionOdds | undefined)[];
  /** Column index of this position's worst event, or -1. */
  worst: number;
}

/** Positions × upcoming events, riskiest position first. Pure: also used by tests and the Today card. */
export function buildMatrix(positions: Position[], exposures: EventExposure[], now: number, maxEvents = 4): { events: EventExposure[]; rows: MatrixRow[] } {
  const events = exposures.filter((x) => phaseOf(x.event, now) !== "done").slice(0, maxEvents);
  const rows = positions.map((p) => {
    const cells = events.map((x) => x.odds.find((o) => o.market === p.market && o.side === p.side));
    let worst = -1;
    cells.forEach((c, i) => {
      if (c && (worst < 0 || c.withEvent > cells[worst]!.withEvent)) worst = i;
    });
    return { p, cells, worst };
  });
  const top = (r: MatrixRow) => (r.worst >= 0 ? r.cells[r.worst]!.withEvent : -1);
  rows.sort((a, b) => top(b) - top(a) || b.p.notional - a.p.notional);
  return { events, rows };
}
