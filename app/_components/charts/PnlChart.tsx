import type { PnlPoint } from "../../_lib/portfolio";
import c from "./charts.module.css";

/**
 * Cumulative PnL, server-rendered: an area against the zero line, green above
 * and red below (split with a clip at zero), a dotted grid with dollar
 * labels and day ticks. No client JS.
 *
 * It takes the size of its box: the line and area stretch (strokes keep their
 * width), the labels and the last-value dot are HTML placed by percentage, so
 * a tall box gets a tall chart, not a short one floating in blank space.
 */
export function PnlChart({ points }: { points: PnlPoint[] }) {
  if (points.length < 2) return null;
  const t0 = points[0]!.t;
  const t1 = points.at(-1)!.t;
  let lo = 0;
  let hi = 0;
  for (const p of points) {
    lo = Math.min(lo, p.pnl);
    hi = Math.max(hi, p.pnl);
  }
  const span = hi - lo || 1;
  lo -= span * 0.08;
  hi += span * 0.08;
  // Percent of the plot, both ways.
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * 100;
  const y = (v: number) => (1 - (v - lo) / (hi - lo)) * 100;
  const zero = y(0);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(2)} ${y(p.pnl).toFixed(2)}`).join("");
  const area = `${line}L100 ${zero.toFixed(2)}L0 ${zero.toFixed(2)}Z`;
  const ticks = [hi, (hi + lo) / 2, lo].map((v) => ({ v, y: y(v) }));
  const days: number[] = [];
  const DAY = 86_400_000;
  const stepDays = Math.max(1, Math.round((t1 - t0) / DAY / 6));
  for (let d = Math.ceil(t0 / DAY) * DAY; d <= t1; d += stepDays * DAY) days.push(d);
  const fmt = (v: number) => {
    const a = Math.abs(v);
    const s = a >= 1e6 ? `${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(1)}K` : a.toFixed(0);
    return `${v < 0 ? "−" : ""}$${s}`;
  };
  const last = points.at(-1)!;
  const id = `pnl${Math.round(t0 / 1000) % 100000}`;
  return (
    <div className={c.fill} style={{ "--gutter": "60px", "--min": "240px" } as React.CSSProperties} role="img" aria-label={`PnL over the period: ${fmt(last.pnl)}`}>
      <div className={c.plot}>
        {ticks.map((t) => (
          <span key={t.v} className={c.rule} style={{ top: `${t.y}%` }}>
            <i>{fmt(t.v)}</i>
          </span>
        ))}
        <span className={c.zero} style={{ top: `${zero}%` }} />
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className={c.lines} aria-hidden="true">
          <defs>
            <linearGradient id={`${id}-up`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" style={{ stopColor: "var(--up)" }} stopOpacity="0.32" />
              <stop offset="1" style={{ stopColor: "var(--up)" }} stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`${id}-dn`} x1="0" x2="0" y1="1" y2="0">
              <stop offset="0" style={{ stopColor: "var(--down)" }} stopOpacity="0.32" />
              <stop offset="1" style={{ stopColor: "var(--down)" }} stopOpacity="0" />
            </linearGradient>
            <clipPath id={`${id}-a`}>
              <rect x="-2" y="-2" width="104" height={zero + 2} />
            </clipPath>
            <clipPath id={`${id}-b`}>
              <rect x="-2" y={zero} width="104" height={102 - zero} />
            </clipPath>
          </defs>
          <g clipPath={`url(#${id}-a)`}>
            <path d={area} fill={`url(#${id}-up)`} />
            <path d={line} fill="none" style={{ stroke: "var(--up)" }} strokeWidth="1.6" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </g>
          <g clipPath={`url(#${id}-b)`}>
            <path d={area} fill={`url(#${id}-dn)`} />
            <path d={line} fill="none" style={{ stroke: "var(--down)" }} strokeWidth="1.6" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </g>
        </svg>
        <span className={c.dot} style={{ left: "100%", top: `${y(last.pnl)}%`, color: last.pnl >= 0 ? "var(--up)" : "var(--down)" }} />
      </div>
      <div className={c.days} aria-hidden="true">
        {days.map((d) => (
          <span key={d} style={{ left: `${x(d)}%` }}>
            {new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })}
          </span>
        ))}
      </div>
    </div>
  );
}
