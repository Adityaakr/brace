import { useId } from "react";
import { useHydrated } from "../../../_lib/useHydrated";
import type { Point } from "@/lib/world/market";
import m from "./market.module.css";

/**
 * The market's line: for an Up/Down round, the asset's price across the
 * round with the price to beat as a dashed line and the live price as a
 * tag; for an event outcome, World's YES probability over the week.
 *
 * Drawn to its box: the path stretches (the stroke keeps its width through
 * vector-effect), labels are HTML placed by percentage, so nothing distorts
 * and the box keeps one height whatever the data (no layout shift).
 */
export function MarketChart({
  points,
  mode,
  from,
  to,
  reference,
  referenceLabel,
  live,
  emptyNote,
}: {
  points: Point[];
  mode: "price" | "prob";
  /** Visible window, epoch ms: a round's open and close. */
  from: number;
  to: number;
  reference?: number | null;
  referenceLabel?: string;
  /** The latest value, drawn as a tag at the line's end. */
  live?: number | null;
  emptyNote: string;
}) {
  // useId's colons are fine inside url(#…) only when escaped; strip them instead.
  const fadeId = `wm-fade-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  // Clock times are the reader's, so they are written once the page runs in the browser.
  const hydrated = useHydrated();
  const pts = points.filter((p) => p.t >= from - 60_000 && p.t <= to);
  if (pts.length < 2) {
    return (
      <div className={m.chart} data-empty="">
        <p className={m.chartEmpty}>{emptyNote}</p>
      </div>
    );
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of pts) {
    lo = Math.min(lo, p.p);
    hi = Math.max(hi, p.p);
  }
  if (reference != null) {
    lo = Math.min(lo, reference);
    hi = Math.max(hi, reference);
  }
  if (mode === "prob") {
    lo = Math.max(0, lo - 0.05);
    hi = Math.min(1, hi + 0.05);
  } else {
    const pad = Math.max((hi - lo) * 0.15, hi * 0.0004);
    lo -= pad;
    hi += pad;
  }
  const t0 = Math.min(from, pts[0].t);
  const t1 = Math.max(to, pts[pts.length - 1].t);
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * 100;
  const y = (v: number) => (1 - (v - lo) / (hi - lo || 1)) * 100;
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(2)} ${y(p.p).toFixed(2)}`).join("");
  const end = pts[pts.length - 1];
  const area = `${line}L${x(end.t).toFixed(2)} 100L${x(pts[0].t).toFixed(2)} 100Z`;
  const fmt = (v: number) =>
    mode === "prob" ? `${Math.round(v * 100)}%` : `$${v.toLocaleString("en-US", { minimumFractionDigits: v < 10 ? 4 : 2, maximumFractionDigits: v < 10 ? 4 : 2 })}`;
  const value = live ?? end.p;
  const above = reference != null ? value >= reference : true;
  const ticks = [hi, (hi + lo) / 2, lo];
  // In the reader's time zone: a day or more of history reads as dates, a round as clock times.
  const timeFmt = new Intl.DateTimeFormat("en-US", t1 - t0 > 20 * 3_600_000 ? { month: "short", day: "numeric" } : { hour: "2-digit", minute: "2-digit", hour12: false });
  const times = mode === "price" ? [t0, (t0 + t1) / 2, t1] : [t0, t1];
  return (
    <div className={m.chart} data-tone={above ? "up" : "down"}>
      <svg className={m.chartSvg} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={fadeId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" className={m.chartFadeTop} />
            <stop offset="1" className={m.chartFadeBottom} />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${fadeId})`} />
        <path d={line} className={m.chartLine} vectorEffect="non-scaling-stroke" />
        {reference != null ? <line x1="0" x2="100" y1={y(reference)} y2={y(reference)} className={m.chartRef} vectorEffect="non-scaling-stroke" /> : null}
      </svg>
      {ticks.map((v, i) => (
        <span key={i} className={m.chartTick} style={{ top: `${y(v)}%` }}>
          {fmt(v)}
        </span>
      ))}
      {reference != null ? (
        // On the side away from the live tag, so the two never cover each other.
        <span className={m.chartRefLabel} data-side={x(end.t) < 55 ? "right" : undefined} style={{ top: `${y(reference)}%` }}>
          {referenceLabel ?? "Target"} {fmt(reference)}
        </span>
      ) : null}
      <span className={`${m.chartLive} num`} style={{ top: `${y(value)}%`, left: `${Math.min(96, x(end.t))}%` }}>
        {fmt(value)}
      </span>
      <span className={m.chartDot} style={{ top: `${y(value)}%`, left: `${x(end.t)}%` }} aria-hidden="true" />
      <div className={m.chartTimes} aria-hidden="true">
        {times.map((t, i) => (
          <span key={i}>{hydrated ? timeFmt.format(t) : "\u00a0"}</span>
        ))}
      </div>
    </div>
  );
}
