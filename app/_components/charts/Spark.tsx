/** A 24-point sparkline as one SVG path; colour follows the direction of the window. Server-rendered, no JS. */
export function Spark({ points, width = 96, height = 28, className }: { points: number[]; width?: number; height?: number; className?: string }) {
  if (points.length < 2) return <svg width={width} height={height} className={className} aria-hidden="true" />;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of points) {
    if (p < lo) lo = p;
    if (p > hi) hi = p;
  }
  const span = hi - lo || 1;
  const step = width / (points.length - 1);
  const y = (p: number) => Math.round((height - 2 - ((p - lo) / span) * (height - 4)) * 10) / 10;
  const d = points.map((p, i) => `${i ? "L" : "M"}${Math.round(i * step * 10) / 10} ${y(p)}`).join("");
  const up = points.at(-1)! >= points[0]!;
  const color = up ? "var(--up)" : "var(--down)";
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={`spark ${className ?? ""}`} aria-hidden="true">
      <path d={`${d}L${width} ${height}L0 ${height}Z`} fill={color} opacity="0.08" />
      <path d={d} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
