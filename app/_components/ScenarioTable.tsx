import type { Position, SlateEvent } from "../_lib/model";
import { fmtLiqMove, fmtMove, fmtPct, fmtProb, fmtUsd, unreachable } from "../_lib/format";
import { moveFor } from "../_lib/events";
import { scenarioRows } from "../_lib/scenario";
import s from "./ScenarioTable.module.css";

/** Outcome → move → PnL → margin left, worst first, for one position through one event. */
export function ScenarioTable({ position, event }: { position: Position; event: SlateEvent }) {
  const outcomes = event.outcomes.map((o) => ({ ...o, move: moveFor(event, position.market, o) }));
  const rows = scenarioRows(position, outcomes);
  return (
    <div className="table-scroll">
      <table className={`table ${s.table}`}>
        <caption className="sr-only">
          {position.market} {position.side} scenarios for the {event.title}
        </caption>
        <thead>
          <tr>
            <th scope="col">Outcome</th>
            <th scope="col" className="r">
              Odds
            </th>
            <th scope="col" className="r">
              Move
            </th>
            <th scope="col" className="r">
              PnL
            </th>
            <th scope="col" className="r">
              Margin left
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.outcome} data-liq={r.liquidated ? "" : undefined}>
              <th scope="row" className={s.outcome}>
                {r.outcome}
              </th>
              <td className="r num">{fmtProb(r.prob)}</td>
              <td className={`r num ${r.move < 0 ? "down" : r.move > 0 ? "up" : ""}`}>{fmtMove(r.move)}</td>
              <td className={`r num ${r.pnl < 0 ? "down" : r.pnl > 0 ? "up" : ""}`}>{fmtUsd(r.pnl, { sign: true })}</td>
              <td className="r">
                <MarginCell left={r.marginLeft} pct={r.marginLeftPct} liquidated={r.liquidated} />
              </td>
            </tr>
          ))}
          {unreachable(position.side, position.liqDistance) ? null : (
          <tr className={s.liqRow}>
            <th scope="row" className={s.outcome}>
              Liquidation level
            </th>
            <td className="r num faint">—</td>
            <td className="r num" data-band-text="critical">
              {fmtLiqMove(position.side, position.liqDistance)}
            </td>
            <td className="r num down">{fmtUsd(-position.notional * position.liqDistance, { sign: true })}</td>
            <td className="r">
              <MarginCell left={0} pct={0} liquidated />
            </td>
          </tr>
          )}
        </tbody>
      </table>
      <p className={`tiny faint ${s.note}`}>
        Moves are modeled per outcome for {position.market}, assuming the price jumps straight to the move. Outcome odds
        {event.outcomes.some((o) => o.source === "kalshi")
          ? " for the decision come from Kalshi's public board"
          : event.outcomes.some((o) => o.source === "polymarket")
            ? " for the decision come from Polymarket's public board"
            : " are modeled"}.
      </p>
    </div>
  );
}

function MarginCell({ left, pct, liquidated }: { left: number; pct: number; liquidated: boolean }) {
  if (liquidated) {
    return <span className="chip" data-band="critical">Liquidated</span>;
  }
  const b = pct < 0.25 ? "danger" : pct < 0.6 ? "watch" : "calm";
  return (
    <span className={s.margin}>
      <span className="num">{fmtUsd(left)}</span>
      <span className={s.meter} aria-label={`${fmtPct(pct, 0)} of buffer left`}>
        <span className="fill" data-band={b} style={{ width: `${Math.min(100, Math.max(2, pct * 100))}%` }} />
      </span>
    </span>
  );
}
