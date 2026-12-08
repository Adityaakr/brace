import { fmtPct, fmtPrice, fmtUsd, fmtUsdCompact } from "../../_lib/format";
import type { Curve } from "../payoff";
import h from "../hedge.module.css";

const W = 640;
const H = 280;
const PAD = { l: 58, r: 14, t: 16, b: 40 };

/** About four round ticks across a range, always including 0. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  const span = max - min;
  if (!(span > 0)) return [0];
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((x) => x * mag).find((x) => x >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

export interface ChartMarker {
  move: number;
  label: string;
  tone: "before" | "after";
}

/**
 * P&L through the window against the price move, held as it is and with the
 * play: a server-renderable SVG with a fixed aspect ratio, so nothing shifts
 * when the numbers change. The scenario table under it carries the same
 * figures as text.
 */
export function PayoffChart({
  curves,
  span,
  sd,
  mark,
  side,
  markers,
  labels,
  summary,
}: {
  curves: Curve[];
  span: number;
  /** One window σ, fraction of price. */
  sd: number;
  mark: number;
  side: "long" | "short";
  markers: ChartMarker[];
  labels: Record<Curve["key"], string>;
  /** The chart in one sentence, for screen readers. */
  summary: string;
}) {
  const all = curves.flatMap((c) => c.points.map(([, y]) => y));
  let lo = Math.min(0, ...all);
  let hi = Math.max(0, ...all);
  const pad = (hi - lo) * 0.08 || 1;
  lo -= pad;
  hi += pad;
  const x = (m: number) => PAD.l + ((m + span) / (2 * span)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + ((hi - v) / (hi - lo)) * (H - PAD.t - PAD.b);
  const path = (c: Curve) => c.points.map(([m, v], i) => `${i ? "L" : "M"}${x(m).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  const yTicks = niceTicks(lo, hi);
  const xTicks = [-3, -1, 0, 1, 3].map((k) => k * sd).filter((m) => Math.abs(m) <= span + 1e-12);
  // The 3σ move against the position, shaded: the stress the worst case is taken at.
  const stressFrom = side === "long" ? Math.max(-span, -3 * sd) : 0;
  const stressTo = side === "long" ? 0 : Math.min(span, 3 * sd);

  return (
    <figure className={h.chart}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} preserveAspectRatio="xMidYMid meet">
        <rect className={h.stressBand} x={x(stressFrom)} y={PAD.t} width={Math.max(0, x(stressTo) - x(stressFrom))} height={H - PAD.t - PAD.b} />
        {yTicks.map((v) => (
          <g key={`y${v}`}>
            <line className={v === 0 ? h.zero : h.grid} x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} />
            <text className={h.tick} x={PAD.l - 8} y={y(v) + 4} textAnchor="end">
              {v === 0 ? "$0" : fmtUsdCompact(v).replace(/^-/, "−")}
            </text>
          </g>
        ))}
        {xTicks.map((m) => (
          <g key={`x${m}`}>
            <line className={h.grid} x1={x(m)} x2={x(m)} y1={PAD.t} y2={H - PAD.b} />
            <text className={h.tick} x={x(m)} y={H - PAD.b + 16} textAnchor="middle">
              {m === 0 ? "0" : `${m > 0 ? "+" : "−"}${Math.round(Math.abs(m) / sd)}σ`}
            </text>
            <text className={h.tickSub} x={x(m)} y={H - PAD.b + 30} textAnchor="middle">
              {m === 0 ? fmtPrice(mark) : `${m > 0 ? "+" : "−"}${fmtPct(Math.abs(m), 1)}`}
            </text>
          </g>
        ))}
        {markers
          .filter((k) => Math.abs(k.move) <= span)
          .map((k) => (
            <g key={`${k.tone}${k.move}`} className={h.marker} data-tone={k.tone}>
              <line x1={x(k.move)} x2={x(k.move)} y1={PAD.t} y2={H - PAD.b} />
              <text x={x(k.move) + (k.move < 0 ? 5 : -5)} y={PAD.t + 16 + (k.tone === "after" ? 22 : 0)} textAnchor={k.move < 0 ? "start" : "end"}>
                {k.label}
              </text>
            </g>
          ))}
        {curves.map((c) => (
          <path key={c.key} className={h.curve} data-k={c.key} d={path(c)} />
        ))}
      </svg>
      <figcaption className={h.legend}>
        {curves.map((c) => (
          <span key={c.key} data-k={c.key}>
            <i aria-hidden="true" />
            {labels[c.key]}
          </span>
        ))}
        <span data-k="stress">
          <i aria-hidden="true" />
          3σ move against you
        </span>
      </figcaption>
    </figure>
  );
}

/** "−$1,000" / "+$42.10": a P&L figure with its sign. */
export function pnl(v: number): string {
  if (Math.abs(v) < 0.005) return "$0.00";
  return fmtUsd(v, { cents: Math.abs(v) < 1_000, sign: true });
}
