import type { CrowdSeries } from "../../_lib/crowd";

export const SERIES_COLORS = ["#40f1f0", "#ff8b73", "#eb9f2d", "#b69cff"];

/**
 * The crowd's odds over the last week, one line per outcome, Polymarket and
 * Kalshi style: dotted gridlines at 0/25/50/75/100% (or tighter when the
 * odds live in a band), the latest value as a dot at the end of each line,
 * and day ticks along the bottom. Pure SVG from the server.
 */
export function OddsChart({ series, width = 640, height = 220 }: { series: CrowdSeries[]; width?: number; height?: number }) {
  const withPts = series.filter((s) => s.points.length > 1);
  if (!withPts.length) return null;
  const padL = 4;
  const padR = 44;
  const padT = 10;
  const padB = 22;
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
  const w = width - padL - padR;
  const h = height - padT - padB;
  const x = (t: number) => padL + ((t - t0) / (t1 - t0 || 1)) * w;
  const y = (p: number) => padT + h - (Math.min(p, top) / top) * h;
  const f = (n: number) => Math.round(n * 10) / 10;
  const days: number[] = [];
  const DAY = 86_400_000;
  for (let d = Math.ceil(t0 / DAY) * DAY; d <= t1; d += DAY) days.push(d);
  const dayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" style={{ display: "block", height: "auto" }} role="img" aria-label="Crowd odds over the last week">
      {grid.map((g) => (
        <g key={g}>
          <line x1={padL} x2={padL + w} y1={f(y(g))} y2={f(y(g))} stroke="rgb(255 255 255 / 0.1)" strokeDasharray="2 4" />
          <text x={width - 2} y={f(y(g)) + 4} textAnchor="end" fontSize="11" fill="rgb(255 255 255 / 0.42)">
            {Math.round(g * 100)}%
          </text>
        </g>
      ))}
      {days.filter((_, i) => days.length <= 8 || i % 2 === 0).map((d) => (
        <text key={d} x={f(x(d))} y={height - 4} textAnchor="middle" fontSize="11" fill="rgb(255 255 255 / 0.42)">
          {dayFmt.format(d)}
        </text>
      ))}
      {withPts.map((s, i) => {
        const c = SERIES_COLORS[series.indexOf(s) % SERIES_COLORS.length];
        const d = s.points.map((p, j) => `${j ? "L" : "M"}${f(x(p.t))} ${f(y(p.p))}`).join("");
        const last = s.points.at(-1)!;
        return (
          <g key={s.label + i}>
            <path d={d} fill="none" stroke={c} strokeWidth="1.8" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            <circle cx={f(x(last.t))} cy={f(y(last.p))} r="4" fill={c} />
            <circle cx={f(x(last.t))} cy={f(y(last.p))} r="8" fill={c} opacity="0.2" />
          </g>
        );
      })}
    </svg>
  );
}
