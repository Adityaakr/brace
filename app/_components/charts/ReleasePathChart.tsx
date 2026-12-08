import type { LadderLevel, ProofWindow } from "@/lib/backtest/proof";
import type { BacktestKind } from "@/lib/backtest/releases";
import { fmtProb } from "../../_lib/format";
import { barsPath, dotsPath, f2, linear, linePath, logScale, logTicks, niceTicks, Pane, timeTicks, Verticals, XAxis } from "./kit";
import { KIND_COLOR } from "./RecordChart";
import k from "./charts.module.css";

const GUTTER = 64;
/** Axis prices: whole numbers from 10 up, two significant digits below. */
const axisPrice = (v: number) => (v >= 10 ? Math.round(v).toLocaleString("en-US") : String(+v.toPrecision(2)));
const pct = (v: number, d = 1) => `${(v * 100).toFixed(d).replace(/\.0$/, "")}%`;

/**
 * One market at every release, the way a strategy tester draws trades on the
 * price: the price at each release window's open (log scale) with the release
 * marked; under it, the window's largest drop and rise against the 20x
 * liquidation levels (a bar past a dashed line is a liquidation); under that,
 * the liq odds the model quoted for those two positions before the release,
 * with a dot where it was touched.
 */
export function ReleasePathChart({ symbol, windows, level, id, leverage }: { symbol: string; windows: ProofWindow[]; level: LadderLevel; id: string; leverage: number }) {
  if (windows.length < 2) return null;
  const ts = windows.map((w) => Date.parse(w.at));
  const t0 = ts[0]!;
  const t1 = ts.at(-1)!;
  const pad = (t1 - t0) * 0.006;
  const x = linear(t0 - pad, t1 + pad);
  const yearXs = timeTicks(t0, t1)
    .filter((t) => t.major)
    .map((t) => x(t.t));
  const kinds = [...new Set(windows.map((w) => w.kind))] as BacktestKind[];

  // Price, log scale.
  const lo = Math.min(...windows.map((w) => w.low)) * 0.92;
  const hi = Math.max(...windows.map((w) => w.high)) * 1.06;
  const py = logScale(lo, hi, 100, 0);
  const price = linePath(windows.map((w, i) => [x(ts[i]!), py(w.open)] as const));
  const touchedAny = (w: ProofWindow) => !!(w.long?.hit || w.short?.hit);

  // Window range against the liquidation levels.
  const downs = windows.map((w) => (w.open - w.low) / w.open);
  const ups = windows.map((w) => (w.high - w.open) / w.open);
  const sorted = [...downs, ...ups].sort((a, b) => a - b);
  const p97 = sorted[Math.floor(sorted.length * 0.97)] ?? 0;
  const span = Math.max(level.long, level.short) * 1.7 > p97 ? Math.max(level.long, level.short) * 1.7 : p97 * 1.1;
  const ry = linear(-span, span, 100, 0);
  const rangeBars = (hit: boolean) =>
    barsPath(windows.flatMap((w, i) => (touchedAny(w) === hit ? [{ x: x(ts[i]!), y0: ry(-downs[i]!), y1: ry(ups[i]!) }] : [])));
  const clipped = windows.filter((_, i) => downs[i]! > span || ups[i]! > span).length;

  // Quoted odds.
  const ps = windows.flatMap((w) => [w.long?.p ?? 0, w.short?.p ?? 0]);
  const pMax = Math.min(1, Math.max(0.02, ...ps) * 1.1);
  const qy = linear(0, pMax, 100, 0);
  const qDots = (side: "long" | "short", hit: boolean) => dotsPath(windows.flatMap((w, i) => (w[side] && w[side]!.hit === hit ? [[x(ts[i]!), qy(w[side]!.p)] as const] : [])));

  const longHits = windows.filter((w) => w.long?.hit).length;
  const shortHits = windows.filter((w) => w.short?.hit).length;
  const longExp = windows.reduce((a, w) => a + (w.long?.p ?? 0), 0);
  const shortExp = windows.reduce((a, w) => a + (w.short?.p ?? 0), 0);

  return (
    <figure className={k.figure} aria-labelledby={`${id}-cap`}>
      <figcaption id={`${id}-cap`} className="sr-only">
        {`${symbol} at ${windows.length} releases. ${leverage}x long: quoted ${f2(longExp)} touches in total, ${longHits} happened. ${leverage}x short: quoted ${f2(shortExp)}, ${shortHits} happened.`}
      </figcaption>
      <Pane
        height={200}
        gutter={GUTTER}
        label={`${symbol} at each release (window open, log scale)`}
        rules={logTicks(lo, hi).map((v) => ({ y: py(v), label: axisPrice(v) }))}
      >
        <Verticals xs={yearXs} />
        <path d={price} className={k.price} />
        {kinds.map((kind) => (
          <path key={kind} d={dotsPath(windows.flatMap((w, i) => (w.kind === kind && !touchedAny(w) ? [[x(ts[i]!), py(w.open)] as const] : [])))} className={k.releaseDot} style={{ stroke: KIND_COLOR[kind] }} />
        ))}
        <path d={dotsPath(windows.flatMap((w, i) => (touchedAny(w) ? [[x(ts[i]!), py(w.open)] as const] : [])))} className={k.liqDot} />
      </Pane>
      <Pane
        height={150}
        gutter={GUTTER}
        n={windows.length}
        label="Largest drop and rise in the 90-minute window"
        rules={[
          { y: ry(level.short), label: `+${pct(level.short, 2)}`, tone: "danger" as const },
          { y: ry(-level.long), label: `−${pct(level.long, 2)}`, tone: "danger" as const },
          ...niceTicks(0, span, 2)
            .filter((v) => v > 0 && Math.abs(v - level.long) / level.long > 0.25 && v <= span)
            .flatMap((v) => [
              { y: ry(v), label: `+${pct(v)}` },
              { y: ry(-v), label: `−${pct(v)}` },
            ]),
          { y: ry(0), tone: "zero" as const },
        ]}
        overlay={
          <>
            <span className={k.levelTag} style={{ top: `${ry(level.short)}%` }}>
              {leverage}x short liquidates
            </span>
            <span className={k.levelTag} data-below="" style={{ top: `${ry(-level.long)}%` }}>
              {leverage}x long liquidates
            </span>
          </>
        }
      >
        <Verticals xs={yearXs} />
        <path d={rangeBars(false)} className={`${k.bars} ${k.rangeCalm}`} />
        <path d={rangeBars(true)} className={`${k.bars} ${k.rangeHit}`} />
      </Pane>
      <Pane
        height={120}
        gutter={GUTTER}
        label={`Quoted ${leverage}x liq odds before each release (large dot: touched)`}
        rules={niceTicks(0, pMax, 3)
          .filter((v) => v <= pMax)
          .map((v) => ({ y: qy(v), label: v === 0 ? "0" : fmtProb(v), tone: v === 0 ? ("zero" as const) : undefined }))}
      >
        <Verticals xs={yearXs} />
        <path d={qDots("short", false)} className={`${k.qDot} ${k.hitShort}`} />
        <path d={qDots("long", false)} className={`${k.qDot} ${k.hitLong}`} />
        <path d={qDots("short", true)} className={`${k.hitDot} ${k.hitShort}`} />
        <path d={qDots("long", true)} className={`${k.hitDot} ${k.hitLong}`} />
      </Pane>
      <XAxis gutter={GUTTER} ticks={timeTicks(t0, t1).map((t) => ({ x: x(t.t), label: t.label, major: t.major }))} />
      {clipped ? <p className={`tiny faint ${k.note}`}>{`${clipped} window${clipped === 1 ? "" : "s"} moved past ±${pct(span)} and ${clipped === 1 ? "is" : "are"} cut at the edge.`}</p> : null}
    </figure>
  );
}
