import type { RecordPoint } from "@/lib/backtest/proof-view";
import type { BacktestKind } from "@/lib/backtest/releases";
import { areaPath, barsPath, dotsPath, EndLabel, f2, linear, niceTicks, Pane, stepPath, timeTicks, Verticals, XAxis } from "./kit";
import k from "./charts.module.css";

/** One colour per release type, from the calendar's category tokens. */
export const KIND_COLOR: Record<BacktestKind, string> = {
  cpi: "var(--cat-inflation)",
  ppi: "var(--cat-commodities)",
  pce: "var(--cat-supply)",
  jobs: "var(--cat-jobs-growth)",
  gdp: "var(--cat-earnings)",
  fomc: "var(--cat-rates)",
};
export const KIND_SHORT: Record<BacktestKind, string> = { cpi: "CPI", jobs: "Jobs", fomc: "Fed", pce: "PCE", gdp: "GDP", ppi: "PPI" };

const GUTTER = 64;
/** Where the model's fits start (lib/backtest/releases.ts periodOf). */
const PHASES = [
  { from: -Infinity, to: Date.UTC(2024, 11, 1), label: "Out of sample" },
  { from: Date.UTC(2024, 11, 1), to: Date.UTC(2026, 0, 1), label: "Touch factor set" },
  { from: Date.UTC(2026, 0, 1), to: Infinity, label: "Jumps fitted" },
];

const fmtDay = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/**
 * The backtest as a strategy tester shows a strategy: each release is one
 * trade. Top: levels touched against touches expected, running, with the
 * fit periods shaded. Middle: each release's touches beyond (or short of)
 * its quotes. Bottom: which release it was. Every value is also in the
 * table under the chart.
 */
export function RecordChart({ points, id, kinds }: { points: RecordPoint[]; id: string; kinds: BacktestKind[] }) {
  if (points.length < 2) return null;
  const t0 = points[0]!.at;
  const t1 = points.at(-1)!.at;
  const pad = (t1 - t0) * 0.006;
  const x = linear(t0 - pad, t1 + pad);
  const last = points.at(-1)!;
  const top = Math.max(last.cumHits, last.cumExpected) * 1.06;
  const y = linear(0, top, 100, 0);
  const ticks = niceTicks(0, top, 4).filter((v) => v <= top);
  const hits = stepPath(points.map((p) => [x(p.at), y(p.cumHits)] as const));
  const hitPts = points.map((p) => [x(p.at), y(p.cumHits)] as const);
  const exp = stepPath(points.map((p) => [x(p.at), y(p.cumExpected)] as const));
  const yearXs = timeTicks(t0, t1)
    .filter((t) => t.major)
    .map((t) => x(t.t));

  // Excess pane: symmetric around zero.
  const ex = points.map((p) => p.hits - p.expected);
  const exMax = Math.max(1, ...ex.map(Math.abs));
  const ey = linear(-exMax, exMax, 100, 0);
  const exTicks = niceTicks(0, exMax, 2).filter((v) => v > 0 && v <= exMax);
  const over = points.flatMap((p, i) => (ex[i]! > 0 ? [{ x: x(p.at), y0: ey(0), y1: ey(ex[i]!) }] : []));
  const under = points.flatMap((p, i) => (ex[i]! <= 0 ? [{ x: x(p.at), y0: ey(0), y1: ey(ex[i]!) }] : []));

  const phases = PHASES.map((ph) => ({ ...ph, x0: x(Math.max(ph.from, t0 - pad)), x1: x(Math.min(ph.to, t1 + pad)) })).filter((ph) => ph.x1 > ph.x0);
  // End labels, kept inside the pane and pushed apart when the two totals sit close;
  // gridline values under them are dropped.
  const yh = Math.max(7, y(last.cumHits));
  let ye = Math.max(7, y(last.cumExpected));
  if (Math.abs(yh - ye) < 14) ye = last.cumHits >= last.cumExpected ? yh + 14 : yh - 14;
  const clear = (v: number) => Math.abs(y(v) - yh) > 9 && Math.abs(y(v) - ye) > 9;
  const ratio = last.cumExpected > 0 ? last.cumHits / last.cumExpected : null;

  return (
    <figure className={k.figure} aria-labelledby={`${id}-cap`}>
      <figcaption id={`${id}-cap`} className="sr-only">
        {`Running total over ${points.length} releases, ${fmtDay(t0)} to ${fmtDay(t1)}: ${last.cumHits} levels touched against ${f2(last.cumExpected)} expected${ratio ? ` (${ratio.toFixed(2)}×)` : ""}.`}
      </figcaption>
      <Pane
        height={250}
        gutter={GUTTER}
        label="Running total"
        rules={ticks.map((v) => ({ y: y(v), label: clear(v) ? v.toLocaleString("en-US") : undefined, tone: v === 0 ? "zero" : undefined }))}
        overlay={
          <>
            {phases.map((ph) => (
              <span key={ph.label} className={k.phase} data-i={PHASES.findIndex((p) => p.label === ph.label)} style={{ left: `${ph.x0}%`, width: `${f2(ph.x1 - ph.x0)}%` }}>
                <i>{ph.label}</i>
              </span>
            ))}
            <EndLabel y={yh} color="var(--accent-hi)">
              {last.cumHits.toLocaleString("en-US")}
              <small>touched</small>
            </EndLabel>
            <EndLabel y={ye} color="var(--text-2)">
              {Math.round(last.cumExpected).toLocaleString("en-US")}
              <small>expected</small>
            </EndLabel>
          </>
        }
      >
        <defs>
          <linearGradient id={`${id}-g`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" style={{ stopColor: "var(--violet)" }} stopOpacity="0.34" />
            <stop offset="1" style={{ stopColor: "var(--violet)" }} stopOpacity="0" />
          </linearGradient>
        </defs>
        <Verticals xs={yearXs} />
        <path d={areaPath(hits, hitPts, 100)} fill={`url(#${id}-g)`} />
        <path d={exp} className={k.expected} />
        <path d={hits} className={k.touched} />
      </Pane>
      <Pane
        height={96}
        gutter={GUTTER}
        n={points.length}
        label="Each release: touched − expected"
        rules={[
          ...exTicks.flatMap((v) => [
            { y: ey(v), label: `+${v}` },
            { y: ey(-v), label: `−${v}` },
          ]),
          { y: ey(0), tone: "zero" as const },
        ]}
      >
        <Verticals xs={yearXs} />
        <path d={barsPath(under)} className={`${k.bars} ${k.barsUnder}`} />
        <path d={barsPath(over)} className={`${k.bars} ${k.barsOver}`} />
      </Pane>
      <Pane height={14} gutter={GUTTER} n={points.length}>
        {kinds.map((kind) => (
          <path key={kind} d={dotsPath(points.filter((p) => p.kind === kind).map((p) => [x(p.at), 50] as const))} className={k.kindDot} style={{ stroke: KIND_COLOR[kind] }} />
        ))}
      </Pane>
      <XAxis gutter={GUTTER} ticks={timeTicks(t0, t1).map((t) => ({ x: x(t.t), label: t.label, major: t.major }))} />
      <p className={`tiny faint ${k.note}`}>
        Shading: before December 2024 no fit saw the releases (out of sample); December 2024 – 2025, the touch factor was chosen with these windows in view; 2026, the release
        jumps were fitted on these releases.
      </p>
    </figure>
  );
}
