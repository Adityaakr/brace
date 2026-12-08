import type { CSSProperties } from "react";
import c from "./stat-charts.module.css";

export interface DistBin {
  lo: number;
  hi: number;
  n: number;
}

export interface DistMarker {
  x: number;
  label: string;
  /** risk: a level that hurts (liquidation); accent: the model's own; neutral: anything else. */
  tone: "risk" | "accent" | "neutral";
}

/**
 * A histogram of past values (filled bars) with an optional comparison set on
 * the same bins (dashed outline), and labelled vertical markers. Bars at or
 * past `riskFrom` turn red. Server-renderable, no client JS; every label is
 * HTML, so it stays legible at any width.
 */
export function DistributionChart({
  bins,
  overlay,
  top,
  markers = [],
  riskFrom,
  fmtX,
  ticks,
  summary,
  legend,
  height = 170,
}: {
  bins: DistBin[];
  overlay?: DistBin[];
  /** Right end of the x axis (the bins' last edge). */
  top: number;
  markers?: DistMarker[];
  riskFrom?: number;
  fmtX: (x: number) => string;
  /** X tick values; default: five even steps. */
  ticks?: number[];
  /** The chart in one sentence, for screen readers. */
  summary: string;
  legend: { bars: string; overlay?: string; risk?: string };
  height?: number;
}) {
  const maxN = Math.max(1, ...bins.map((b) => b.n), ...(overlay ?? []).map((b) => b.n));
  const yTop = niceCount(maxN);
  const x = (v: number) => (Math.min(Math.max(v, 0), top) / top) * 100;
  const y = (n: number) => 100 - (n / yTop) * 100;
  const gap = 0.6;
  const xs = ticks ?? [0, 0.25, 0.5, 0.75, 1].map((k) => k * top);
  const yTicks = [0, yTop / 2, yTop].filter((v) => Number.isInteger(v));
  const step = overlay?.length
    ? overlay.map((b, i) => `${i ? "L" : "M"}${x(b.lo).toFixed(2)} ${y(b.n).toFixed(2)}H${x(b.hi).toFixed(2)}`).join("") + `V100`
    : null;
  const shown = markers.filter((m) => m.x >= 0 && m.x <= top * 1.0001).sort((a, b) => a.x - b.x);
  return (
    <figure className={c.fig} style={{ "--gutter": "34px", "--plot-h": `${height}px` } as CSSProperties}>
      <div className={c.plot} role="img" aria-label={summary}>
        {yTicks.map((v) => (
          <span key={v} className={c.rule} style={{ top: `${y(v)}%` }} data-zero={v === 0 ? "" : undefined}>
            <i>{Math.round(v)}</i>
          </span>
        ))}
        <svg className={c.svg} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {bins.map((b) =>
            b.n > 0 ? (
              <rect
                key={b.lo}
                className={c.bar}
                data-risk={riskFrom !== undefined && b.lo >= riskFrom - 1e-12 ? "" : undefined}
                x={x(b.lo) + gap / 2}
                width={Math.max(0.2, x(b.hi) - x(b.lo) - gap)}
                y={y(b.n)}
                height={100 - y(b.n)}
              />
            ) : null,
          )}
          {step ? <path className={c.overlay} d={step} /> : null}
        </svg>
        {shown.map((m, i) => (
          <span
            key={`${m.label}${m.x}`}
            className={c.marker}
            data-tone={m.tone}
            data-side={x(m.x) > 62 ? "end" : undefined}
            style={{ left: `${x(m.x)}%`, "--row": i % 3 } as CSSProperties}
          >
            <b>{m.label}</b>
          </span>
        ))}
      </div>
      <div className={c.xAxis} aria-hidden="true">
        {xs.map((v, i) => (
          <span key={v} style={{ left: `${x(v)}%` }} data-edge={i === 0 ? "start" : i === xs.length - 1 ? "end" : undefined}>
            {fmtX(v)}
          </span>
        ))}
      </div>
      <figcaption className={c.legend}>
        <span data-k="bar">
          <i aria-hidden="true" />
          {legend.bars}
        </span>
        {legend.overlay ? (
          <span data-k="overlay">
            <i aria-hidden="true" />
            {legend.overlay}
          </span>
        ) : null}
        {legend.risk ? (
          <span data-k="risk">
            <i aria-hidden="true" />
            {legend.risk}
          </span>
        ) : null}
      </figcaption>
    </figure>
  );
}

/** A round count axis end: 2, 4, 5, 10, 15, 20, 25, 30, 40, 50 … */
export function niceCount(n: number): number {
  if (n <= 2) return 2;
  if (n <= 4) return 4;
  const mag = 10 ** Math.floor(Math.log10(n));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((k) => k * mag).find((v) => v >= n) ?? 10 * mag;
}
