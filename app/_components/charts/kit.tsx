/**
 * Shared chart parts for data-dense, server-rendered charts (no client JS):
 * a pane is an HTML box whose marks are one SVG stretched over it
 * (viewBox 0–100 both ways, strokes kept at their pixel width), and whose
 * labels, gridline values and ticks are HTML placed by percentage, so the text
 * stays crisp and legible at any width while the marks fill the box.
 *
 * Marks are drawn as few paths as possible (all bars of a kind in one path,
 * all dots in another), which keeps a 200-release chart to a few kilobytes.
 * Dots are zero-length round-capped segments: with a non-scaling stroke they
 * stay round however the pane is stretched.
 *
 * Used by /proof, the market and event pages; any page can compose them.
 */
import type { CSSProperties, ReactNode } from "react";
import k from "./kit.module.css";

/** Two decimals: coordinates ship in HTML and in the RSC payload. */
export const f2 = (n: number) => Math.round(n * 100) / 100;

/** Linear map of [d0, d1] onto [r0, r1] (percent of the pane), clamped. */
export function linear(d0: number, d1: number, r0 = 0, r1 = 100) {
  const span = d1 - d0 || 1;
  return (v: number) => f2(r0 + (Math.min(Math.max(v, Math.min(d0, d1)), Math.max(d0, d1)) - d0) / span * (r1 - r0));
}

/** Log map of [d0, d1] (both > 0) onto [r0, r1], clamped. */
export function logScale(d0: number, d1: number, r0 = 0, r1 = 100) {
  const l0 = Math.log(d0);
  const span = Math.log(d1) - l0 || 1;
  return (v: number) => f2(r0 + ((Math.log(Math.min(Math.max(v, d0), d1)) - l0) / span) * (r1 - r0));
}

export type Pt = readonly [number, number];

/** A polyline. */
export function linePath(pts: readonly Pt[]): string {
  return pts.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join("");
}

/** A step line: flat to each next x, then up or down. */
export function stepPath(pts: readonly Pt[]): string {
  return pts.map(([x, y], i) => (i ? `H${x}V${y}` : `M${x} ${y}`)).join("");
}

/** The area between a line and a baseline y. */
export function areaPath(line: string, pts: readonly Pt[], base: number): string {
  if (!pts.length) return "";
  return `${line}L${pts.at(-1)![0]} ${base}L${pts[0]![0]} ${base}Z`;
}

/** Dots at points: zero-length segments, round caps (style: stroke-width, stroke-linecap: round). */
export function dotsPath(pts: readonly Pt[]): string {
  return pts.map(([x, y]) => `M${x} ${y}h0`).join("");
}

/** Vertical bars from y0 to y1 at x (style: stroke-width sets the bar width). */
export function barsPath(bars: readonly { x: number; y0: number; y1: number }[]): string {
  return bars.map((b) => `M${b.x} ${b.y0}V${b.y1}`).join("");
}

/** Round steps for an axis: 1, 2, 2.5 or 5 × 10^k, about `count` of them from 0 or lo to hi. */
export function niceTicks(lo: number, hi: number, count = 4): number[] {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(+v.toPrecision(12));
  return out;
}

/** Ticks for a log price axis: 1, 2 and 5 × 10^k inside [lo, hi]; falls back to the ends. */
export function logTicks(lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++)
    for (const m of [1, 2, 5]) {
      const v = m * 10 ** e;
      if (v >= lo && v <= hi) out.push(+v.toPrecision(6));
    }
  return out.length >= 2 ? out : [lo, hi];
}

/** Year and half-year ticks between two times (ms), labelled "2024" and "Jul". */
export function timeTicks(t0: number, t1: number): { t: number; label: string; major: boolean }[] {
  const out: { t: number; label: string; major: boolean }[] = [];
  const y0 = new Date(t0).getUTCFullYear();
  const y1 = new Date(t1).getUTCFullYear();
  for (let y = y0; y <= y1 + 1; y++)
    for (const m of [0, 6]) {
      const t = Date.UTC(y, m, 1);
      if (t >= t0 && t <= t1) out.push({ t, label: m ? "Jul" : String(y), major: !m });
    }
  return out;
}

export interface Rule {
  /** Percent from the top. */
  y: number;
  label?: string;
  /** zero: a solid baseline; level: a dashed level line in the accent. */
  tone?: "zero" | "level" | "danger";
}

/**
 * One pane: gridlines and their values (right gutter), the marks (an SVG over
 * the plot, 0–100 both ways), and any HTML overlay placed by percentage.
 * `height` is the plot's height in px; `n` sizes bars to the count.
 */
export function Pane({
  height,
  rules = [],
  children,
  overlay,
  n,
  label,
  className,
  gutter,
}: {
  height: number | string;
  rules?: Rule[];
  children?: ReactNode;
  overlay?: ReactNode;
  n?: number;
  label?: ReactNode;
  className?: string;
  gutter?: number;
}) {
  return (
    <div className={`${k.pane} ${className ?? ""}`} style={{ "--h": typeof height === "number" ? `${height}px` : height, ...(n ? { "--n": n } : {}), ...(gutter ? { "--gutter": `${gutter}px` } : {}) } as CSSProperties}>
      {label ? <span className={k.paneLabel}>{label}</span> : null}
      <div className={k.plot}>
        {rules.map((r, i) => (
          <span key={`${r.y}-${i}`} className={k.rule} data-tone={r.tone} style={{ top: `${r.y}%` }}>
            {r.label ? <i>{r.label}</i> : null}
          </span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className={k.svg} aria-hidden="true">
          {children}
        </svg>
        {overlay}
      </div>
    </div>
  );
}

/** Time ticks under a stack of panes. */
export function XAxis({ ticks, gutter }: { ticks: { x: number; label: string; major?: boolean }[]; gutter?: number }) {
  return (
    <div className={k.xaxis} aria-hidden="true" style={gutter ? ({ "--gutter": `${gutter}px` } as CSSProperties) : undefined}>
      {ticks.map((t) => (
        <span key={`${t.x}-${t.label}`} style={{ left: `${t.x}%` }} data-major={t.major ? "" : undefined}>
          {t.label}
        </span>
      ))}
    </div>
  );
}

/** Vertical guide lines through the marks (year boundaries), drawn inside a Pane's SVG. */
export function Verticals({ xs, className }: { xs: number[]; className?: string }) {
  return <path d={xs.map((x) => `M${x} 0V100`).join("")} className={`${k.vline} ${className ?? ""}`} vectorEffect="non-scaling-stroke" />;
}

export interface LegendItem {
  label: ReactNode;
  /** CSS colour (a token). */
  color: string;
  shape?: "line" | "dash" | "dot" | "bar" | "area";
}

export function Legend({ items, className }: { items: LegendItem[]; className?: string }) {
  return (
    <ul className={`${k.legend} ${className ?? ""}`}>
      {items.map((it, i) => (
        <li key={i}>
          <i data-shape={it.shape ?? "line"} style={{ color: it.color }} aria-hidden="true" />
          {it.label}
        </li>
      ))}
    </ul>
  );
}

/** A label pinned to the right gutter at a y (percent), e.g. a line's last value. */
export function EndLabel({ y, children, color }: { y: number; children: ReactNode; color?: string }) {
  return (
    <span className={k.endLabel} style={{ top: `${y}%`, color }}>
      {children}
    </span>
  );
}

/**
 * CSS-only tabs: radio inputs and labels, no JS. Each panel shows when its
 * radio is checked (the stylesheet matches by position, up to six tabs).
 */
export function RadioTabs({ name, tabs, label, defaultIndex = 0 }: { name: string; label: string; tabs: { key: string; label: ReactNode; panel: ReactNode }[]; defaultIndex?: number }) {
  return (
    <div className={k.tabs}>
      <div className={`seg ${k.tabBar}`} role="radiogroup" aria-label={label}>
        {tabs.map((t, i) => (
          <label key={t.key} className={k.tab}>
            <input type="radio" name={name} value={t.key} defaultChecked={i === defaultIndex} className={k.radio} data-i={i} />
            <span>{t.label}</span>
          </label>
        ))}
      </div>
      {tabs.map((t, i) => (
        <div key={t.key} className={k.tabPanel} data-i={i}>
          {t.panel}
        </div>
      ))}
    </div>
  );
}
