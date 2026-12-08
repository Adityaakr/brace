import type { CSSProperties } from "react";
import c from "./stat-charts.module.css";

export interface EventPnl {
  id: string;
  at: number;
  /** P&L held as is, and with the play. */
  held: number;
  with: number;
  liqHeld?: boolean;
  liqWith?: boolean;
}

/**
 * A backtest strip: one pair of bars per past event (held as is, and with the
 * play) around the zero line, and under it the running total of each. Red
 * dots mark windows that would have liquidated. Server-renderable, no client
 * JS; labels are HTML.
 */
export function EventPnlChart({
  events,
  fmtY,
  summary,
  labels,
  showWith = true,
}: {
  events: EventPnl[];
  fmtY: (v: number) => string;
  summary: string;
  labels: { held: string; with: string };
  /** False when the play itself could not be replayed: only the held bars draw. */
  showWith?: boolean;
}) {
  const n = events.length;
  if (!n) return null;
  // Per-event bars.
  let lo = 0;
  let hi = 0;
  for (const e of events) {
    lo = Math.min(lo, e.held, showWith ? e.with : 0);
    hi = Math.max(hi, e.held, showWith ? e.with : 0);
  }
  const pad = (hi - lo) * 0.08 || 1;
  lo -= pad;
  hi += pad;
  const y = (v: number) => ((hi - v) / (hi - lo)) * 100;
  const slot = 100 / n;
  const bw = Math.max(0.15, slot * (showWith ? 0.36 : 0.6));
  const cx = (i: number) => slot * (i + 0.5);

  // Running totals.
  const cumH: number[] = [];
  const cumW: number[] = [];
  let a = 0;
  let b = 0;
  for (const e of events) {
    a += e.held;
    b += e.with;
    cumH.push(a);
    cumW.push(b);
  }
  let clo = Math.min(0, ...cumH, ...(showWith ? cumW : []));
  let chi = Math.max(0, ...cumH, ...(showWith ? cumW : []));
  const cpad = (chi - clo) * 0.1 || 1;
  clo -= cpad;
  chi += cpad;
  const cy = (v: number) => ((chi - v) / (chi - clo)) * 100;
  const line = (xs: number[]) => xs.map((v, i) => `${i ? "L" : "M"}${cx(i).toFixed(2)} ${cy(v).toFixed(2)}`).join("");

  // Year ticks: the first event of each calendar year.
  const years: { i: number; y: number }[] = [];
  events.forEach((e, i) => {
    const yr = new Date(e.at).getUTCFullYear();
    if (!years.length || years[years.length - 1]!.y !== yr) years.push({ i, y: yr });
  });
  const rules = (l: number, h: number) => [h, 0, l].filter((v, i, arr) => arr.indexOf(v) === i);

  return (
    <figure className={c.fig} style={{ "--gutter": "56px" } as CSSProperties} role="img" aria-label={summary}>
      <div className={c.plot} style={{ "--plot-h": "150px" } as CSSProperties}>
        <span className={c.plotLabel}>Each past release</span>
        {rules(lo + pad, hi - pad).map((v) => (
          <span key={v} className={c.rule} style={{ top: `${y(v)}%` }} data-zero={v === 0 ? "" : undefined}>
            <i>{fmtY(v)}</i>
          </span>
        ))}
        <svg className={c.svg} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {events.map((e, i) => {
            const x0 = showWith ? cx(i) - bw - 0.05 : cx(i) - bw / 2;
            return (
              <g key={e.id}>
                <rect className={c.held} x={x0} width={bw} y={Math.min(y(e.held), y(0))} height={Math.max(0.4, Math.abs(y(e.held) - y(0)))} />
                {showWith ? <rect className={c.with} x={cx(i) + 0.05} width={bw} y={Math.min(y(e.with), y(0))} height={Math.max(0.4, Math.abs(y(e.with) - y(0)))} /> : null}
              </g>
            );
          })}
        </svg>
        {events.map((e, i) =>
          e.liqHeld ? <span key={`l${e.id}`} className={c.dot} style={{ left: `${cx(i)}%`, top: `${y(Math.min(e.held, showWith ? e.with : e.held))}%` }} title={`${e.id}: liquidated held as is`} /> : null,
        )}
      </div>
      <div className={c.plot} style={{ "--plot-h": "92px" } as CSSProperties}>
        <span className={c.plotLabel}>Running total</span>
        {rules(Math.min(0, ...cumH, ...(showWith ? cumW : [])), Math.max(0, ...cumH, ...(showWith ? cumW : []))).map((v) => (
          <span key={v} className={c.rule} style={{ top: `${cy(v)}%` }} data-zero={v === 0 ? "" : undefined}>
            <i>{fmtY(v)}</i>
          </span>
        ))}
        <svg className={c.svg} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className={c.line} data-k="held" d={line(cumH)} />
          {showWith ? <path className={c.line} data-k="with" d={line(cumW)} /> : null}
        </svg>
      </div>
      <div className={c.xAxis} aria-hidden="true">
        {years.map((t) => (
          <span key={t.y} style={{ left: `${(t.i / n) * 100}%` }} data-edge="start">
            {t.y}
          </span>
        ))}
      </div>
      <figcaption className={c.legend}>
        <span data-k="held">
          <i aria-hidden="true" />
          {labels.held}
        </span>
        {showWith ? (
          <span data-k="with">
            <i aria-hidden="true" />
            {labels.with}
          </span>
        ) : null}
        {events.some((e) => e.liqHeld) ? (
          <span data-k="liq">
            <i aria-hidden="true" />
            Liquidated held as is
          </span>
        ) : null}
      </figcaption>
    </figure>
  );
}
