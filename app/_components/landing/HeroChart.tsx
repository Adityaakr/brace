import type { HourBar } from "@/lib/phoenix";
import type { ChartEvent } from "../../_lib/catalog";
import { fmtPrice } from "../../_lib/format";
import s from "./landing.module.css";

interface Candle {
  t: number;
  o: number;
  c: number;
  l: number;
  h: number;
}

/** Hourly mark bars → daily candles (UTC days); each day opens at the previous close. Pure. */
export function dailyCandles(bars: HourBar[], days = 36): Candle[] {
  const out: Candle[] = [];
  let cur: Candle | null = null;
  let prevClose = bars[0]?.[1] ?? 0;
  for (const [t, c, l, h] of bars) {
    const day = Math.floor(t / 86_400_000) * 86_400_000;
    if (!cur || cur.t !== day) {
      if (cur) {
        out.push(cur);
        prevClose = cur.c;
      }
      cur = { t: day, o: prevClose, c, l: Math.min(l, prevClose), h: Math.max(h, prevClose) };
    } else {
      cur.c = c;
      if (l < cur.l) cur.l = l;
      if (h > cur.h) cur.h = h;
    }
  }
  if (cur) out.push(cur);
  return out.slice(-days);
}

/** The releases the chart marks: those inside its candles' span. Pure. */
export function chartMarks(bars: HourBar[], events: ChartEvent[]): ChartEvent[] {
  const cs = dailyCandles(bars);
  if (cs.length < 5) return [];
  const t0 = cs[0]!.t;
  const t1 = cs.at(-1)!.t + 86_400_000;
  return events.filter((e) => e.at >= t0 && e.at < t1);
}

const W = 760;
const H = 300;
const LEFT = 70;

/**
 * The template's candlestick panel, drawn from Phoenix's real hourly mark:
 * daily candles (cyan up, graphite down), y ticks on the left, dates under,
 * and a dotted line at every release that moved the market. Server SVG, no JS.
 */
export function HeroChart({ bars, events }: { bars: HourBar[]; events: ChartEvent[] }) {
  const cs = dailyCandles(bars);
  if (cs.length < 5) return null;
  const lo = Math.min(...cs.map((c) => c.l));
  const hi = Math.max(...cs.map((c) => c.h));
  const pad = (hi - lo) * 0.08;
  const y = (v: number) => H - ((v - (lo - pad)) / (hi + pad - (lo - pad))) * H;
  const step = (W - LEFT) / cs.length;
  const x = (i: number) => LEFT + i * step + step / 2;
  const t0 = cs[0]!.t;
  const t1 = cs.at(-1)!.t + 86_400_000;
  const tx = (t: number) => LEFT + ((t - t0) / (t1 - t0)) * (W - LEFT);
  const ticks = [0.15, 0.5, 0.85].map((f) => lo + (hi - lo) * f);
  const marks = chartMarks(bars, events);
  const labels = cs.filter((_, i) => i % Math.ceil(cs.length / 8) === 0);
  const fmtD = (t: number) => new Date(t).toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC" });

  return (
    <figure className={s.chart}>
      <svg viewBox={`0 0 ${W} ${H + 26}`} role="img" aria-label={`Daily candles over ${cs.length} days, ${marks.length} releases marked`}>
        {ticks.map((v) => (
          <g key={v}>
            <text x={0} y={y(v) + 4} className={s.chartTick}>
              {fmtPrice(v)}
            </text>
          </g>
        ))}
        {marks.map((e) => (
          <line key={e.id} x1={tx(e.at)} x2={tx(e.at)} y1={6} y2={H} className={s.chartEvent} />
        ))}
        {cs.map((c, i) => {
          const up = c.c >= c.o;
          const top = y(Math.max(c.o, c.c));
          const bh = Math.max(1.5, Math.abs(y(c.o) - y(c.c)));
          return (
            <g key={c.t} data-up={up ? "" : undefined} className={s.candle}>
              <line x1={x(i)} x2={x(i)} y1={y(c.h)} y2={y(c.l)} />
              <rect x={x(i) - step * 0.3} y={top} width={step * 0.6} height={bh} rx={1.5} />
            </g>
          );
        })}
        {labels.map((c) => (
          <text key={c.t} x={x(cs.indexOf(c))} y={H + 20} textAnchor="middle" className={s.chartTick}>
            {fmtD(c.t)}
          </text>
        ))}
      </svg>
    </figure>
  );
}
