import Link from "next/link";
import type { PositionOdds, Position, SlateEvent } from "../_lib/model";
import { cssPct, fmtLev, fmtLiqMove, fmtMove, fmtPct, fmtPrice, fmtUsd, unreachable } from "../_lib/format";
import { moveFor } from "../_lib/events";
import { ModeledBadge, OddsCompare, OddsFigure } from "./Odds";
import { InputsDrawer } from "./InputsDrawer";
import s from "./Position.module.css";

/**
 * Liquidation ruler: the mark in the middle, the liquidation level, and the
 * release's 1σ / 2σ jump bands. Pure CSS positioning, so it costs no JS and
 * scales to any width.
 */
export function LiqRuler({ position, jumpSd, outcomes }: { position: Position; jumpSd: number; outcomes: { label: string; move: number }[] }) {
  const d = position.liqDistance;
  const range = Math.max(d * 1.35, jumpSd * 2.6, 0.01);
  const at = (x: number) => cssPct(0.5 + (x / range) * 0.5);
  const liqX = position.side === "long" ? -d : d;
  const clampedLiq = Math.max(-range, Math.min(range, liqX));
  const offscale = Math.abs(liqX) > range;
  return (
    <div className={s.ruler} role="img" aria-label={`Liquidation ${fmtPct(d, 2)} ${position.side === "long" ? "below" : "above"} mark. A one-sigma release move is ${fmtPct(jumpSd, 1)}.`}>
      <div className={s.track}>
        <span className={s.band2} style={{ left: at(-2 * jumpSd), right: `calc(100% - ${at(2 * jumpSd)})` }} />
        <span className={s.band1} style={{ left: at(-jumpSd), right: `calc(100% - ${at(jumpSd)})` }} />
        <span
          className={s.danger}
          data-side={position.side}
          style={position.side === "long" ? { left: 0, right: `calc(100% - ${at(clampedLiq)})` } : { left: at(clampedLiq), right: 0 }}
        />
        {outcomes.map((o) => (
          <span key={o.label} className={s.tick} style={{ left: at(Math.max(-range, Math.min(range, o.move))) }} title={`${o.label}: ${fmtMove(o.move)}`} />
        ))}
        <span className={s.mark} style={{ left: "50%" }} />
        <span className={s.liq} style={{ left: at(clampedLiq) }} data-off={offscale ? "" : undefined} />
      </div>
      <div className={s.labels}>
        <span className={s.liqLabel} style={{ left: at(clampedLiq) }} data-side={position.side}>
          Liq {fmtLiqMove(position.side, d)}
          {offscale ? " →" : ""}
        </span>
        <span className={s.markLabel} style={{ left: "50%" }}>
          Mark
        </span>
      </div>
      <div className={s.legend}>
        <span>
          <i className={s.lg1} /> ±1σ release move
        </span>
        <span>
          <i className={s.lg2} /> ±2σ
        </span>
        <span>
          <i className={s.lgTick} /> outcomes
        </span>
      </div>
    </div>
  );
}

export function PositionHead({ p }: { p: Position }) {
  return (
    <div className={s.head}>
      <div className="row" style={{ "--gap": "10px" } as React.CSSProperties}>
        <span className={s.sym}>{p.market}</span>
        <span className="side" data-side={p.side}>
          {p.side}
        </span>
        <span className={`num ${s.lev}`}>{fmtLev(p.leverage)}</span>
        <span className="chip" title={p.marginMode === "cross" ? "Shares margin with your other positions" : "Margin ring-fenced to this position"}>
          {p.marginMode}
        </span>
      </div>
      <span className={`num ${p.unrealizedPnl >= 0 ? "up" : "down"} ${s.pnl}`}>{fmtUsd(p.unrealizedPnl, { sign: true, cents: true })}</span>
    </div>
  );
}

export function PositionStats({ p }: { p: Position }) {
  return (
    <dl className={s.stats}>
      <div>
        <dt>Notional</dt>
        <dd className="num">{fmtUsd(p.notional)}</dd>
      </div>
      <div>
        <dt>Margin</dt>
        <dd className="num">{fmtUsd(p.collateral)}</dd>
      </div>
      <div>
        <dt>Mark</dt>
        <dd className="num">{fmtPrice(p.markPrice)}</dd>
      </div>
      <div>
        <dt>Liq price</dt>
        {p.liqPrice > 0 && !unreachable(p.side, p.liqDistance) ? (
          <dd className="num" data-band-text="danger">
            {fmtPrice(p.liqPrice)}
          </dd>
        ) : (
          <dd className="num faint" title="Margin covers a fall to zero">
            none
          </dd>
        )}
      </div>
    </dl>
  );
}

export function PositionCard({
  p,
  odds,
  event,
  href,
  neutralizeHref,
}: {
  p: Position;
  odds?: PositionOdds;
  event: SlateEvent;
  href?: string;
  /** Link to this position's Neutralize ticket for the event. */
  neutralizeHref?: string;
}) {
  const jumpSd = event.jumpSd[p.market] ?? 0.012;
  const outcomes = event.outcomes.map((o) => ({ label: o.label, move: moveFor(event, p.market, o) }));
  return (
    <article className={`card ${s.card}`} aria-label={`${p.market} ${p.side} ${fmtLev(p.leverage)}`}>
      <PositionHead p={p} />
      <PositionStats p={p} />
      <LiqRuler position={p} jumpSd={jumpSd} outcomes={outcomes} />
      {odds ? (
        <div className={s.oddsBlock}>
          <div className={s.oddsHead}>
            <div className="stack" style={{ "--gap": "6px" } as React.CSSProperties}>
              <span className="eyebrow">Liq odds · {event.short} window</span>
              <OddsFigure p={odds.withEvent} size="lg" label={`liq odds through the ${event.title}`} />
            </div>
            <ModeledBadge />
          </div>
          <OddsCompare withEvent={odds.withEvent} quiet={odds.quiet} eventLabel={event.phrase.replace(/^the /, "")} />
          {odds.crossLabel ? <p className="tiny faint">{odds.crossLabel}</p> : null}
          <InputsDrawer odds={odds} position={p} />
        </div>
      ) : null}
      {neutralizeHref ? (
        // One loud action per screen region: primary only where the event can
        // plausibly liquidate the position (High or Severe), quiet otherwise.
        <Link
          className={`btn ${odds && odds.withEvent >= 0.05 ? "btn-primary" : ""} ${s.neutralize}`}
          href={neutralizeHref}
          prefetch={false}
        >
          Neutralize for {event.short}
        </Link>
      ) : null}
      {href ? (
        <a className={`small link ${s.more}`} href={href}>
          Scenario table →
        </a>
      ) : null}
    </article>
  );
}
