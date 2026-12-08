import type { ChartEvent } from "../../_lib/catalog";
import { fmtDayEt, fmtMove, niceTicks } from "../../_lib/format";
import type { HourBar } from "@/lib/phoenix";
import s from "./EventChart.module.css";

/**
 * Hourly mark with every release that moves the market drawn on it: past
 * releases carry the largest move in the hour after, upcoming ones sit in the
 * shaded future, and dashed lines show where an isolated position at `lev`
 * opened now would be liquidated. Server-rendered SVG plus HTML labels (the
 * SVG stretches; text does not), so it costs no client JavaScript.
 */
export function EventChart({
  bars,
  events,
  now,
  mark: liveMark,
  lev,
  maintenanceRate,
  fill,
}: {
  bars: HourBar[];
  events: ChartEvent[];
  now: number;
  /** Live mark, for the liquidation lines; defaults to the last close. */
  mark: number | null;
  lev: number;
  maintenanceRate: number;
  /** Grow to the height of the container (a grid cell stretched to its row). */
  fill?: boolean;
}) {
  const t0 = bars[0]![0];
  const last = bars.at(-1)!;
  // Show what is scheduled in the next 8 days, past the "now" line.
  const soon = events.filter((e) => e.at > now && e.at - now < 8 * 86_400_000).at(-1);
  const t1 = Math.max(last[0] + 3600_000, now) + (soon ? soon.at - now + 18 * 3600_000 : 12 * 3600_000);
  const mark = liveMark ?? last[1];
  const d = Math.max(0.001, 1 / lev - maintenanceRate);
  const liqLong = mark * (1 - d);
  const liqShort = mark * (1 + d);
  let lo = Math.min(liqLong, ...bars.map((b) => b[2]));
  let hi = Math.max(liqShort, ...bars.map((b) => b[3]));
  const pad = (hi - lo) * 0.06;
  lo -= pad;
  hi += pad;

  const W = 1000;
  const H = 300;
  const x = (t: number) => ((t - t0) / (t1 - t0)) * W;
  const y = (p: number) => H - ((p - lo) / (hi - lo)) * H;
  const pct = (t: number) => `${((t - t0) / (t1 - t0)) * 100}%`;
  const ypct = (p: number) => `${(y(p) / H) * 100}%`;

  const line = bars.map((b, i) => `${i ? "L" : "M"}${x(b[0] + 1800_000).toFixed(1)},${y(b[1]).toFixed(1)}`).join("");
  const area = `${line}L${x(last[0] + 1800_000).toFixed(1)},${H}L${x(t0 + 1800_000).toFixed(1)},${H}Z`;
  // Price ticks, minus any that would print on top of a liq label.
  const ticks = niceTicks(lo + (hi - lo) * 0.06, hi - (hi - lo) * 0.06, 4).filter((t) => Math.abs(y(t.value) - y(liqLong)) > 22 && Math.abs(y(t.value) - y(liqShort)) > 22);
  const shown = events.filter((e) => e.at >= t0 && e.at <= t1);
  const next = shown.find((e) => e.at > now);
  // Pack labels into the first of three rows where they clear the previous label.
  const rowEnd = [-Infinity, -Infinity, -Infinity];
  const rows = shown.map((e) => {
    const at = ((e.at - t0) / (t1 - t0)) * 100;
    const r = Math.max(0, rowEnd.findIndex((end) => at - end > 9));
    rowEnd[r] = at;
    return r;
  });
  const days = Math.round((last[0] - t0) / 86_400_000);

  return (
    <figure className={s.fig} data-fill={fill ? "" : undefined}>
      <div className={s.plot}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={s.svg} aria-hidden="true">
          <defs>
            <linearGradient id="ec-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity="0.16" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          <rect x={x(now)} y="0" width={Math.max(0, W - x(now))} height={H} className={s.future} />
          {ticks.map((t) => (
            <line key={t.value} x1="0" x2={W} y1={y(t.value)} y2={y(t.value)} className={s.grid} />
          ))}
          <line x1="0" x2={W} y1={y(liqLong)} y2={y(liqLong)} className={s.liq} />
          <line x1="0" x2={W} y1={y(liqShort)} y2={y(liqShort)} className={s.liq} />
          {shown.map((e) => (
            <line key={e.id} x1={x(e.at)} x2={x(e.at)} y1="0" y2={H} className={e.at > now ? s.evFuture : s.evPast} />
          ))}
          <path d={area} fill="url(#ec-fill)" className={s.area} />
          <path d={line} className={s.line} />
          <line x1={x(now)} x2={x(now)} y1="0" y2={H} className={s.now} />
        </svg>

        {ticks.map((t) => (
          <span key={t.value} className={s.tick} style={{ top: ypct(t.value) }}>
            {t.label}
          </span>
        ))}
        <span className={s.liqLabel} style={{ top: ypct(liqLong) }}>
          {lev}x long liq
        </span>
        <span className={s.liqLabel} style={{ top: ypct(liqShort) }}>
          {lev}x short liq
        </span>
        <span className={s.nowLabel} style={{ left: pct(now) }}>
          now
        </span>
        {shown.map((e, i) => (
          <span
            key={e.id}
            className={s.ev}
            data-future={e.at > now ? "" : undefined}
            data-row={rows[i]}
            data-next={e.id === next?.id ? "" : undefined}
            style={{ left: pct(e.at) }}
            title={`${e.title}, ${fmtDayEt(new Date(e.at).toISOString())}${e.move !== null ? `: largest move in the hour after ${fmtMove(e.move, 1)}` : ""}`}
          >
            <span>{e.label}</span>
            {e.move !== null ? (
              <span className={e.move >= 0 ? "up" : "down"}>{fmtMove(e.move, 1)}</span>
            ) : e.at > now ? (
              <span className="faint">{fmtDayEt(new Date(e.at).toISOString()).replace(/^\w+, /, "")}</span>
            ) : null}
          </span>
        ))}
      </div>
      <figcaption className={s.cap}>
        <span>
          <span className={s.keyLine} /> Mark, hourly, last {days} days
        </span>
        <span>
          <span className={s.keyEv} /> Release · largest move in the hour after
        </span>
        <span>
          <span className={s.keyLiq} /> Liquidation for a new {lev}x isolated position
        </span>
      </figcaption>
    </figure>
  );
}
