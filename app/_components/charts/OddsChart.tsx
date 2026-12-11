import type { CrowdSeries } from "../../_lib/crowd";
import c from "./charts.module.css";

/** One colour per outcome line, as theme tokens (app/globals.css --series-*), so the lines suit both themes. Set them as CSS (style), never as SVG attributes. */
export const SERIES_COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];

/**
 * The crowd's odds over the last week, one line per outcome, Polymarket and
 * Kalshi style: dotted gridlines at 0/25/50/75/100% (or tighter when the
 * odds live in a band), the latest value as a dot at the end of each line,
 * and day ticks along the bottom. Server-rendered, no client JS.
 *
 * It is drawn to the size of its container, not to a fixed aspect: the lines
 * stretch (strokes stay 1.8px), while the labels and the end dots are HTML
 * placed by percentage, so nothing distorts. A card lets the chart take
 * whatever height its row has, instead of leaving that height empty.
 */
export function OddsChart({ series }: { series: CrowdSeries[] }) {
  const withPts = series.filter((s) => s.points.length > 1);
  if (!withPts.length) return null;
  let t0 = Infinity;
  let t1 = -Infinity;
  let pMax = 0;
  for (const s of withPts)
    for (const p of s.points) {
      if (p.t < t0) t0 = p.t;
      if (p.t > t1) t1 = p.t;
      if (p.p > pMax) pMax = p.p;
    }
  const top = pMax > 0.75 ? 1 : pMax > 0.5 ? 0.8 : pMax > 0.25 ? 0.6 : Math.max(0.1, Math.ceil(pMax * 20) / 20 + 0.05);
  const grid = [0, top / 4, top / 2, (3 * top) / 4, top];
  const f = (n: number) => Math.round(n * 10) / 10;
  // Percent space: x across the plot, y down from its top.
  const px = (t: number) => f(((t - t0) / (t1 - t0 || 1)) * 100);
  const py = (p: number) => f(100 - (Math.min(p, top) / top) * 100);
  const days: number[] = [];
  const DAY = 86_400_000;
  for (let d = Math.ceil(t0 / DAY) * DAY; d <= t1; d += DAY) days.push(d);
  const dayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const ticks = days.filter((_, i) => days.length <= 8 || i % 2 === 0);
  const color = (s: CrowdSeries) => SERIES_COLORS[series.indexOf(s) % SERIES_COLORS.length];
  return (
    <div className={c.fill} role="img" aria-label="Crowd odds over the last week">
      <div className={c.plot}>
        {grid.map((g) => (
          <span key={g} className={c.rule} style={{ top: `${py(g)}%` }}>
            <i>{Math.round(g * 100)}%</i>
          </span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className={c.lines} aria-hidden="true">
          {withPts.map((s, i) => (
            <path key={s.label + i} d={s.points.map((p, j) => `${j ? "L" : "M"}${px(p.t)} ${py(p.p)}`).join("")} fill="none" style={{ stroke: color(s) }} strokeWidth="1.8" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        {withPts.map((s, i) => {
          const last = s.points.at(-1)!;
          return <span key={s.label + i} className={c.dot} style={{ left: `${px(last.t)}%`, top: `${py(last.p)}%`, color: color(s) }} />;
        })}
      </div>
      <div className={c.days} aria-hidden="true">
        {ticks.map((d) => (
          <span key={d} style={{ left: `${px(d)}%` }}>
            {dayFmt.format(d)}
          </span>
        ))}
      </div>
    </div>
  );
}
