/**
 * The accuracy page's charts: server-rendered, no client JS, readable in both
 * themes through tokens and currentColor. Every mark has its number in text
 * beside it or in the table under it.
 */
import type { BacktestBucket, BacktestSource, Ci } from "@/lib/backtest/dataset";
import { offBeyondNoise, SOURCE_SHORT, type RatioRow } from "@/lib/backtest/view";
import { fmtProb } from "../_lib/format";
import s from "./calibration.module.css";

/** A probability or an observed share; a share of exactly none says so instead of "0%". */
export function share(x: number): string {
  return x > 0 ? fmtProb(x) : "none";
}

const AXIS_MAX = 0.5;
const TICKS = [0, 0.01, 0.05, 0.1, 0.2, 0.3, 0.5];
/** Square-root scale: liq odds live under 10%, so the low end gets the room. */
const sq = (v: number) => Math.sqrt(Math.min(Math.max(v, 0), AXIS_MAX) / AXIS_MAX);
const tickLabel = (t: number) => (t === 0 ? "0" : `${Math.round(t * 100)}%`);

export interface ReliabilitySeries {
  source: BacktestSource;
  points: BacktestBucket[];
}

/**
 * Reliability diagram: mean quote (x) against the share touched (y), per
 * bucket, with the bucket's 95% interval (whole releases resampled) as a
 * vertical bar and its size growing with the number of quotes (log scale).
 */
export function ReliabilityDiagram({ series, id }: { series: ReliabilitySeries[]; id: string }) {
  const W = 360;
  const H = 330;
  const P = { l: 40, r: 14, t: 12, b: 40 };
  const x = (v: number) => P.l + sq(v) * (W - P.l - P.r);
  const y = (v: number) => H - P.b - sq(v) * (H - P.t - P.b);
  const r = (n: number) => 2.6 + 1.15 * Math.log10(Math.max(1, n));
  const desc = series
    .map((ser) => `${SOURCE_SHORT[ser.source]}: ${ser.points.map((b) => `quoted ${fmtProb(b.meanP)}, touched ${share(b.hitRate)} of ${b.n}`).join("; ")}`)
    .join(". ");
  return (
    <figure className={s.fig}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`${id}-t ${id}-d`} className={s.svg}>
        <title id={`${id}-t`}>Reliability diagram: quoted liq odds against the share of levels touched</title>
        <desc id={`${id}-d`}>{desc}</desc>
        {TICKS.map((t) => (
          <g key={t}>
            <line x1={x(0)} x2={x(AXIS_MAX)} y1={y(t)} y2={y(t)} className={s.grid} />
            <line x1={x(t)} x2={x(t)} y1={y(0)} y2={y(AXIS_MAX)} className={s.grid} />
            <text x={P.l - 7} y={y(t) + 3.5} className={s.tick} textAnchor="end">
              {tickLabel(t)}
            </text>
            <text x={x(t)} y={H - P.b + 14} className={s.tick} textAnchor="middle">
              {tickLabel(t)}
            </text>
          </g>
        ))}
        <line x1={x(0)} y1={y(0)} x2={x(AXIS_MAX)} y2={y(AXIS_MAX)} className={s.diag} />
        <text x={x(0.42)} y={y(0.42) + 14} className={s.diagLabel} textAnchor="end">
          calibrated
        </text>
        <text x={x(0.03)} y={y(0.36)} className={s.zoneLabel}>
          touched more than quoted
        </text>
        <text x={x(0.42)} y={y(0.025)} className={s.zoneLabel} textAnchor="end">
          touched less than quoted
        </text>
        {series.map((ser) => (
          <g key={ser.source} data-source={ser.source} className={s.series}>
            {ser.points.map((b) =>
              b.ci ? (
                <g key={`ci-${b.lo}`}>
                  <line x1={x(b.meanP)} x2={x(b.meanP)} y1={y(b.ci[0])} y2={y(b.ci[1])} className={s.ciLine} />
                  <line x1={x(b.meanP) - 3} x2={x(b.meanP) + 3} y1={y(b.ci[0])} y2={y(b.ci[0])} className={s.ciLine} />
                  <line x1={x(b.meanP) - 3} x2={x(b.meanP) + 3} y1={y(b.ci[1])} y2={y(b.ci[1])} className={s.ciLine} />
                </g>
              ) : null,
            )}
            {ser.points.map((b) => (
              <circle key={b.lo} cx={x(b.meanP)} cy={y(b.hitRate)} r={r(b.n)} className={s.pt}>
                <title>{`${SOURCE_SHORT[ser.source]}, quoted ${fmtProb(b.lo)}–${fmtProb(b.hi)}: mean quote ${fmtProb(b.meanP)}, touched ${share(b.hitRate)}${b.ci ? ` (95% ${share(b.ci[0])}–${share(b.ci[1])})` : ""}, ${b.n.toLocaleString("en-US")} quotes, ${b.clusters} releases`}</title>
              </circle>
            ))}
          </g>
        ))}
        <text x={(x(0) + x(AXIS_MAX)) / 2} y={H - 6} className={s.axis} textAnchor="middle">
          Quoted liq odds (mean of the bucket)
        </text>
        <text x={11} y={(y(0) + y(AXIS_MAX)) / 2} className={s.axis} textAnchor="middle" transform={`rotate(-90 11 ${(y(0) + y(AXIS_MAX)) / 2})`}>
          Share touched
        </text>
      </svg>
      <figcaption className={s.legend}>
        {series.map((ser) => (
          <span key={ser.source} data-source={ser.source} className={s.legendItem}>
            <i aria-hidden="true" /> {SOURCE_SHORT[ser.source]}
          </span>
        ))}
        <span className="tiny faint">Bars: 95% interval, resampling whole releases. Size: number of quotes. Square-root axes.</span>
      </figcaption>
    </figure>
  );
}

const R_MIN = 0.25;
const R_MAX = 4;
/** Position of a ratio on the log scale [¼×, 4×], as a percentage of the track. */
export function ratioPos(v: number): number {
  const c = Math.min(R_MAX, Math.max(R_MIN, v));
  return ((Math.log2(c) - Math.log2(R_MIN)) / (Math.log2(R_MAX) - Math.log2(R_MIN))) * 100;
}
const fmtX = (v: number) => (v >= 10 ? v.toFixed(0) : v.toFixed(2));
export const fmtCi = (ci: Ci | null) => (ci ? `${fmtX(ci[0])}–${fmtX(ci[1])}` : "no interval");

/**
 * Touched ÷ expected per slice, with its 95% interval, on a log scale from ¼×
 * to 4× (1× is calibrated). The numbers sit beside each bar.
 */
export function RatioPlot({ rows, label, showSource = true }: { rows: RatioRow[]; label: string; showSource?: boolean }) {
  return (
    <div className={s.rp} role="table" aria-label={label}>
      <div className={s.rpHead} role="row">
        <span role="columnheader">Slice</span>
        <span role="columnheader" className={s.rpScale} aria-label="Touched ÷ expected, log scale">
          {[0.25, 0.5, 1, 2, 4].map((t) => (
            <i key={t} style={{ left: `${ratioPos(t)}%` }}>
              {t === 0.25 ? "¼×" : t === 0.5 ? "½×" : `${t}×`}
            </i>
          ))}
        </span>
        <span role="columnheader" className="r">
          Touched ÷ expected (95%)
        </span>
      </div>
      {rows.map((r) => {
        // Under one expected touch, a ratio says nothing: show the counts, not a dot.
        const thin = r.expected < 1;
        const off = thin ? null : offBeyondNoise(r);
        return (
          <div key={r.key} className={s.rpRow} role="row" data-off={off ?? undefined}>
            <span role="rowheader" className={s.rpLabel}>
              <strong>{r.label}</strong>
              {r.sub ? <span className={`tiny faint ${s.rpSub}`}>{r.sub}</span> : null}
              <span className={`tiny faint ${s.rpSub}`}>
                {showSource ? `${SOURCE_SHORT[r.source]} · ` : ""}n={r.n.toLocaleString("en-US")} · {r.releases} release{r.releases === 1 ? "" : "s"}
              </span>
            </span>
            <span className={s.rpTrack} aria-hidden="true">
              <i className={s.rpOne} style={{ left: `${ratioPos(1)}%` }} />
              {r.ratioCi && !thin ? <i className={s.rpCi} style={{ left: `${ratioPos(r.ratioCi[0])}%`, width: `${Math.max(0.6, ratioPos(r.ratioCi[1]) - ratioPos(r.ratioCi[0]))}%` }} /> : null}
              {r.ratio !== null && !thin ? <b className={s.rpDot} style={{ left: `${ratioPos(r.ratio)}%` }} data-clip={r.ratio > R_MAX || r.ratio < R_MIN ? "" : undefined} /> : null}
            </span>
            <span role="cell" className={`num ${s.rpNum}`}>
              <span className={s.rpRatio}>
                {r.ratio === null || thin ? (
                  <span className="faint">too few to tell</span>
                ) : (
                  <>
                    {r.ratio.toFixed(2)}× <span className="faint">({fmtCi(r.ratioCi)})</span>
                  </>
                )}
              </span>
              <span className="tiny faint">
                {r.hits.toLocaleString("en-US")} touched, {r.expected.toFixed(1)} expected
                {off ? <span className={s.rpFlag}> · {off === "under" ? "understated" : "overstated"}</span> : null}
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}
