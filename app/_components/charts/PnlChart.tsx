import type { PnlPoint } from "../../_lib/portfolio";

/**
 * Cumulative PnL as a server-rendered SVG: an area against the zero line,
 * cyan above and coral below (split with a clip at zero), a dotted grid with
 * dollar labels and day ticks. No client JS.
 */
export function PnlChart({ points, width = 760, height = 240 }: { points: PnlPoint[]; width?: number; height?: number }) {
  if (points.length < 2) return null;
  const padL = 4;
  const padR = 64;
  const padT = 12;
  const padB = 22;
  const w = width - padL - padR;
  const h = height - padT - padB;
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
  const x = (t: number) => padL + ((t - t0) / (t1 - t0 || 1)) * w;
  const y = (v: number) => padT + (1 - (v - lo) / (hi - lo)) * h;
  const zero = y(0);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.pnl).toFixed(1)}`).join("");
  const area = `${line}L${x(t1).toFixed(1)} ${zero.toFixed(1)}L${x(t0).toFixed(1)} ${zero.toFixed(1)}Z`;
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
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" style={{ display: "block", height: "auto" }} role="img" aria-label={`PnL over the period: ${fmt(last.pnl)}`}>
      <defs>
        <linearGradient id={`${id}-up`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#40f1f0" stopOpacity="0.32" />
          <stop offset="1" stopColor="#40f1f0" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}-dn`} x1="0" x2="0" y1="1" y2="0">
          <stop offset="0" stopColor="#ff8b73" stopOpacity="0.32" />
          <stop offset="1" stopColor="#ff8b73" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${id}-a`}>
          <rect x="0" y="0" width={width} height={zero} />
        </clipPath>
        <clipPath id={`${id}-b`}>
          <rect x="0" y={zero} width={width} height={height - zero} />
        </clipPath>
      </defs>
      {ticks.map((t) => (
        <g key={t.v}>
          <line x1={padL} x2={padL + w} y1={t.y} y2={t.y} stroke="rgb(255 255 255 / 0.07)" strokeDasharray="2 4" />
          <text x={padL + w + 8} y={t.y + 4} fill="rgb(255 255 255 / 0.4)" fontSize="11">
            {fmt(t.v)}
          </text>
        </g>
      ))}
      <line x1={padL} x2={padL + w} y1={zero} y2={zero} stroke="rgb(255 255 255 / 0.18)" />
      {days.map((d) => (
        <text key={d} x={x(d)} y={height - 6} fill="rgb(255 255 255 / 0.35)" fontSize="10.5" textAnchor="middle">
          {new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })}
        </text>
      ))}
      <g clipPath={`url(#${id}-a)`}>
        <path d={area} fill={`url(#${id}-up)`} />
        <path d={line} fill="none" stroke="#40f1f0" strokeWidth="1.6" strokeLinejoin="round" />
      </g>
      <g clipPath={`url(#${id}-b)`}>
        <path d={area} fill={`url(#${id}-dn)`} />
        <path d={line} fill="none" stroke="#ff8b73" strokeWidth="1.6" strokeLinejoin="round" />
      </g>
      <circle cx={x(last.t)} cy={y(last.pnl)} r="3.5" fill={last.pnl >= 0 ? "#40f1f0" : "#ff8b73"} />
    </svg>
  );
}
