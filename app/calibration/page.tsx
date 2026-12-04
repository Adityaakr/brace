import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Countdown } from "../_components/Countdown";
import { SectionTabs } from "../_components/shell/SectionTabs";
import { BACKTEST, BACKTEST_KIND_LABEL, pooled } from "../_lib/backtest";
import { getCalibration, getUpcoming } from "../_lib/data";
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
      <header className="page-head">
        <div>
          <span className="eyebrow">Proof · accuracy</span>
          <h1>Does 10% mean 10%?</h1>
          <p>
            Before each event Brace snapshots the liq odds it shows. After the window it checks every level against the real price path. If the
            model is honest, positions quoted near 10% should be touched about one time in ten. This page keeps the score.
          </p>
        </div>
      </header>
      <SectionTabs section="proof" path="/calibration" />
      <Suspense fallback={<div className="card" style={{ minHeight: 360 }} aria-busy="true" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const now = await requestNow(); // reads the live tally: render per request, inside the static shell
  const [{ data }, upcoming] = await Promise.all([getCalibration(), getUpcoming(now)]);
  // States from the clock: a release whose window closed without a receipt is "untracked" (no snapshot was
  // taken), never "upcoming"; future releases only for the next two weeks (the slate runs to 2028).
  const events = data.events
    .map((e) => {
      if (e.state === "settled") return e;
      const at = Date.parse(e.at);
      const state = at + WINDOW_AFTER_MS < now ? ("untracked" as const) : at - WINDOW_BEFORE_MS <= now ? ("live" as const) : ("upcoming" as const);
      return { ...e, state };
    })
    .filter((e) => e.state !== "upcoming" || Date.parse(e.at) < now + 14 * 86_400_000);
  const settled = events.filter((e) => e.state === "settled");
  const next = upcoming[0];
  return (
    <>
      {data.totalPositions > 0 ? (
        <section className={`card card-pad ${s.chartCard}`} aria-labelledby="rel-h">
          <div className="section-head">
            <div className="stack" style={{ "--gap": "4px" } as React.CSSProperties}>
              <span className="eyebrow">Reliability</span>
              <h2 id="rel-h" className="h2">
                Quoted vs touched
              </h2>
            </div>
            <span className="num small muted">{data.totalPositions} positions scored</span>
          </div>
          <Reliability c={data} />
        </section>
      ) : (
        <section className={`panel ${s.first}`} aria-labelledby="first-h">
          <div className={s.firstBody}>
            <span className="eyebrow">Live record</span>
            <h2 id="first-h" className="h2">
              {next ? <>The first live score lands after {next.phrase}.</> : "The first live score lands after the next release."}
            </h2>
            <p className="small muted">
              An hour before the release Brace freezes the liq odds of every open Phoenix position; when the window closes it checks each level against
              the mark. The chart appears here with the first receipt, and every receipt is public.
            </p>
          </div>
          {next ? (
            <div className={s.firstCd}>
              <span className="tiny faint">Window closes in</span>
              <Countdown to={next.windowEnd} serverNow={now} className="num" />
              <Link href={`/r/${next.slug}`} className="small link">
                Its receipt page
              </Link>
            </div>
          ) : null}
        </section>
      )}

      <Backtest />

      <section className="card card-pad" aria-labelledby="ev-h">
        <div className="section-head">
          <h2 id="ev-h" className="h2">
            Events
          </h2>
          <span className="tiny faint">{settled.length} scored</span>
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
              {events.map((e) => (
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
                    <span className="chip" data-band={e.state === "settled" ? "calm" : undefined} data-tone={e.state === "live" ? "accent" : undefined}>
                      {e.state === "settled" ? "Scored" : e.state === "live" ? "In the window" : e.state === "untracked" ? "Not tracked" : "Upcoming"}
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

const WINDOW_BEFORE_MS = 30 * 60_000;
const WINDOW_AFTER_MS = 60 * 60_000;

/** The pre-launch record: 2026 releases replayed on Phoenix's own marks. */
function Backtest() {
  const rows = BACKTEST.rows;
  const two = pooled(rows, "2.00%");
  const lev20 = pooled(rows, "3.06%");
  const pct = (r: { hit: number; n: number }) => (!r.n ? "—" : r.hit === 0 ? "0%" : `${((r.hit / r.n) * 100).toFixed(r.hit / r.n < 0.1 ? 1 : 0)}%`);
  const ratio = two.quiet.hit ? (two.event.hit / two.event.n) / (two.quiet.hit / two.quiet.n) : null;
  return (
    <section className="panel" aria-labelledby="bt-h">
      <div className={s.btHead}>
        <span className="eyebrow">Backtest · {BACKTEST.releases} releases since Jan 2026</span>
        <h2 id="bt-h" className="h2">
          Release windows reach levels that quiet hours rarely do.
        </h2>
        <p className="small muted">
          For every 2026 jobs, CPI and Fed release, Brace replayed Phoenix&apos;s own 1-minute mark through the 90-minute window and counted how often
          price reached a level a given distance away, once as a long and once as a short, against the same window a week earlier. A level 2% away
          was touched in{" "}
          <strong className="num">
            {two.event.hit}/{two.event.n}
          </strong>{" "}
          release windows ({pct(two.event)}) and{" "}
          <span className="num">
            {two.quiet.hit}/{two.quiet.n}
          </span>{" "}
          quiet ones ({pct(two.quiet)}){ratio ? <>, about {Math.round(ratio)}× as often</> : null}. A 20x isolated liquidation, 3.06% away, was touched{" "}
          <span className="num">
            {lev20.event.hit}/{lev20.event.n}
          </span>{" "}
          times on releases and{" "}
          <span className="num">
            {lev20.quiet.hit}/{lev20.quiet.n}
          </span>{" "}
          on quiet days.
        </p>
      </div>
      <div className="table-scroll">
        <table className="table" style={{ minWidth: 560 }}>
          <thead>
            <tr>
              <th scope="col">Market · release</th>
              <th scope="col" className="r">
                Releases
              </th>
              <th scope="col" className="r">
                Largest move
              </th>
              <th scope="col" className="r">
                2% touched, release / quiet
              </th>
              <th scope="col" className="r">
                3.06% (20x), release / quiet
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const a = r.touched["2.00%"];
              const b = r.touched["3.06%"];
              return (
                <tr key={`${r.symbol}-${r.kind}`}>
                  <th scope="row">
                    <strong>{r.symbol}</strong> <span className="muted">{BACKTEST_KIND_LABEL[r.kind]}</span>
                  </th>
                  <td className="r num">{r.releases}</td>
                  <td className="r num">{(r.largestMove * 100).toFixed(1)}%</td>
                  <td className="r num">
                    {a ? (
                      <>
                        {pct(a.event)} <span className="faint">/ {pct(a.quiet)}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="r num">
                    {b ? (
                      <>
                        {b.event.hit}/{b.event.n} <span className="faint">/ {b.quiet.hit}/{b.quiet.n}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className={`tiny faint ${s.btFoot}`}>
        Source: Phoenix 1-minute mark candles, {fmtDayEt(BACKTEST.since)} to {fmtDayEt(BACKTEST.asOf)}; release times from the BLS calendar and settled
        Kalshi Fed events. Method and fitted jump sizes: docs/MODEL.md. A backtest, not a live score: the live record above starts with the first
        receipt.
      </p>
    </section>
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
