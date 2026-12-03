import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getCalibration } from "../_lib/data";
import { requestNow } from "../_lib/time";
import { fmtDayEt, fmtProb } from "../_lib/format";
import type { Calibration, CalibrationBucket } from "../_lib/model";
import s from "./calibration.module.css";

export const metadata: Metadata = {
  title: "Calibration record",
  description: "Every liq-odds quote Brace published before an event, against whether the level was touched. Public, per event.",
};

export default function CalibrationPage() {
  return (
    <div className={`page ${s.wrap}`}>
      <header className="stack rise" style={{ "--gap": "10px" } as React.CSSProperties}>
        <span className="eyebrow">Track record</span>
        <h1 className={s.title}>Does 10% mean 10%?</h1>
        <p className={s.lede}>
          Before each event Brace snapshots the liq odds it shows. After the window it checks every level against the real price path. If the
          model is honest, positions quoted near 10% should be touched about one time in ten. This page keeps the score.
        </p>
      </header>
      <Suspense fallback={<div className="card" style={{ minHeight: 360 }} aria-busy="true" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  await requestNow(); // reads the live tally: render per request, inside the static shell
  const { data, sample } = await getCalibration();
  const settled = data.events.filter((e) => e.state === "settled");
  return (
    <>
      <section className={`card card-pad ${s.chartCard}`} aria-labelledby="rel-h">
        <div className="section-head">
          <div className="stack" style={{ "--gap": "4px" } as React.CSSProperties}>
            <span className="eyebrow">Reliability{sample ? " · awaiting first receipt" : ""}</span>
            <h2 id="rel-h" className="h2">
              Quoted vs touched
            </h2>
          </div>
          <span className="num small muted">{data.totalPositions} positions scored</span>
        </div>
        <Reliability c={data} />
        {data.totalPositions === 0 ? (
          <p className="small muted">
            No event has settled yet. The first receipt is the US jobs report; points appear here as each window closes.
          </p>
        ) : null}
      </section>

      <section className="card card-pad" aria-labelledby="ev-h">
        <div className="section-head">
          <h2 id="ev-h" className="h2">
            Events
          </h2>
          <span className="tiny faint">{settled.length} settled</span>
        </div>
        <div className="table-scroll">
          <table className="table" style={{ minWidth: 420 }}>
            <thead>
              <tr>
                <th scope="col">Event</th>
                <th scope="col" className="r">
                  Positions
                </th>
                <th scope="col" className="r">
                  Brier
                </th>
                <th scope="col" className="r">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {data.events.map((e) => (
                <tr key={e.slug}>
                  <th scope="row">
                    <Link href={`/r/${e.slug}`} className={s.evLink}>
                      {e.title}
                    </Link>
                    <span className="tiny faint"> · {fmtDayEt(e.at)}</span>
                  </th>
                  <td className="r num">{e.positions || "—"}</td>
                  <td className="r num">{e.brier === null ? "—" : e.brier.toFixed(3)}</td>
                  <td className="r">
                    <span className="chip" data-band={e.state === "settled" ? "calm" : undefined}>
                      {e.state === "settled" ? "Settled" : e.state === "live" ? "Live" : e.state === "untracked" ? "Not tracked" : "Upcoming"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={`card card-pad ${s.method}`} aria-labelledby="m-h">
        <h2 id="m-h" className="h2">
          How scoring works
        </h2>
        <ul className="small muted">
          <li>Quotes are frozen before the window opens; nothing is re-quoted after the release.</li>
          <li>A position counts as touched if the most adverse price inside the window reaches its liquidation level.</li>
          <li>
            Buckets group quotes by size. A calibrated model sits on the diagonal; points below it mean Brace overstated the risk, points above mean
            it understated it.
          </li>
          <li>Brier score is the mean squared error of the quotes against outcomes. Lower is better; always quoting 50% scores 0.25.</li>
        </ul>
      </section>
    </>
  );
}

/** Server-rendered SVG: zero JS, crisp at any size, readable in both themes via currentColor + tokens. */
function Reliability({ c }: { c: Calibration }) {
  const W = 320;
  const H = 240;
  const P = { l: 40, r: 12, t: 12, b: 34 };
  const x = (v: number) => P.l + v * (W - P.l - P.r);
  const y = (v: number) => H - P.b - v * (H - P.t - P.b);
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const pts = c.buckets.filter((b) => b.n > 0);
  const maxN = Math.max(1, ...pts.map((b) => b.n));
  return (
    <figure className={s.fig}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby="rel-title rel-desc" className={s.svg}>
        <title id="rel-title">Reliability diagram</title>
        <desc id="rel-desc">
          {pts.length
            ? pts.map((b) => `Quoted ${fmtProb(b.meanQuoted)}, touched ${fmtProb(b.touchedShare)} of ${b.n}`).join("; ")
            : "No settled quotes yet."}
        </desc>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(0)} x2={x(1)} y1={y(t)} y2={y(t)} className={s.grid} />
            <text x={P.l - 8} y={y(t) + 3.5} className={s.tick} textAnchor="end">
              {t * 100}%
            </text>
            <text x={x(t)} y={H - P.b + 16} className={s.tick} textAnchor="middle">
              {t * 100}%
            </text>
          </g>
        ))}
        <line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)} className={s.diag} />
        <text x={x(0.98)} y={y(0.98) + 14} className={s.diagLabel} textAnchor="end">
          perfectly calibrated
        </text>
        {pts.map((b) => (
          <Point key={b.lo} b={b} cx={x(b.meanQuoted)} cy={y(b.touchedShare)} r={4 + 8 * Math.sqrt(b.n / maxN)} />
        ))}
        <text x={(x(0) + x(1)) / 2} y={H - 4} className={s.axis} textAnchor="middle">
          Quoted liq odds
        </text>
      </svg>
      <figcaption className="tiny faint">Vertical: share of positions whose level was touched. Point size: number of positions.</figcaption>
    </figure>
  );
}

function Point({ b, cx, cy, r }: { b: CalibrationBucket; cx: number; cy: number; r: number }) {
  return (
    <circle cx={cx} cy={cy} r={r} className={s.pt}>
      <title>{`${fmtProb(b.lo)}–${fmtProb(b.hi)}: quoted ${fmtProb(b.meanQuoted)}, touched ${fmtProb(b.touchedShare)} (n=${b.n})`}</title>
    </circle>
  );
}
