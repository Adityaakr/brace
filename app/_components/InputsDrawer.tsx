import type { Position, PositionOdds } from "../_lib/model";
import { fmtPct } from "../_lib/format";

/** Every input behind the number, one tap away. Native <details>: zero JS. */
export function InputsDrawer({ odds, position }: { odds: PositionOdds; position: Position }) {
  const i = odds.inputs;
  const cn = position.collateral / position.notional;
  return (
    <details className="drawer">
      <summary>
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" strokeLinecap="round" />
          <circle cx="16" cy="6" r="2" />
          <circle cx="10" cy="12" r="2" />
          <circle cx="18" cy="18" r="2" />
        </svg>
        How this is modeled
      </summary>
      <div className="drawer-body stack" style={{ "--gap": "12px" } as React.CSSProperties}>
        <dl className="kv">
          <dt>Liquidation distance</dt>
          <dd>{fmtPct(i.liqDistance, 2)}</dd>
          <dt>Collateral / notional (C/N)</dt>
          <dd>{fmtPct(cn, 2)}</dd>
          <dt>Maintenance rate (m)</dt>
          <dd>{fmtPct(position.maintenanceRate, 2)}</dd>
          <dt>Volatility (annual, {i.volSource})</dt>
          <dd>{fmtPct(i.vol, 0)}</dd>
          <dt>Release jump (1σ)</dt>
          <dd>{fmtPct(i.jumpSd, 2)}</dd>
          <dt>Window</dt>
          <dd>
            {i.windowMinutes} min, release at +{i.releaseOffsetMinutes}
          </dd>
          <dt>Method</dt>
          <dd>{i.method === "closed-form" ? "Closed form" : "Monte Carlo"}</dd>
          {i.paths ? (
            <>
              <dt>Simulated paths</dt>
              <dd>{i.paths.toLocaleString("en-US")}</dd>
            </>
          ) : null}
        </dl>
        <p className="tiny faint">
          {i.model}. Distance{position.marginMode === "cross" ? " (isolated form shown; cross uses account equity and total maintenance)" : ""}: {position.side === "long" ? "1 − (1 − C/N) / (1 − m)" : "(1 + C/N) / (1 + m) − 1"}. The quiet number is the same
          window with no jump. Odds are an estimate; receipts after each event show how they held up.
        </p>
      </div>
    </details>
  );
}
