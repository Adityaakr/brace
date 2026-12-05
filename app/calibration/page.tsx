import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Countdown } from "../_components/Countdown";
import { SectionTabs } from "../_components/shell/SectionTabs";
import { MODEL_VERSION } from "@/config/models";
import { BACKTEST as MODEL_BACKTEST, backtestSeries, ratio as touchRatio, spanLabel, type BacktestBucket, type BacktestSeries } from "@/lib/backtest/dataset";
import { BACKTEST, BACKTEST_KIND_LABEL, pooled } from "../_lib/backtest";
import { REPO } from "../_lib/changelog";
import { getCalibration, getUpcoming } from "../_lib/data";
import { requestNow } from "../_lib/time";
import { fmtBrier, fmtDayEt, fmtProb } from "../_lib/format";
import type { Calibration, CalibrationBucket } from "../_lib/model";
import s from "./calibration.module.css";

export const metadata: Metadata = {
  title: "Calibration record",
  description: "Every liq-odds quote Brace Markets published before an event, against whether the level was touched. Public, per event.",
};

export default function CalibrationPage() {
  return (
    <div className={`screen ${s.wrap}`}>
      <header className="screen-head">
        <div>
          <h1>Accuracy</h1>
          <p>
            Does 10% mean 10%? Every quoted liq level is checked against the real price path after the window: positions quoted near 10% should be
            touched about one time in ten.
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
      <ModelBacktest />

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
          <LiveBuckets c={data} />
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
                  <td className="r num">{fmtBrier(e.brier)}</td>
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

/** A probability or an observed share; a share of exactly none says so instead of "0%". */
function share(x: number): string {
  return x > 0 ? fmtProb(x) : "none";
}

function bucketLabel(lo: number, hi: number): string {
  return lo > 0 ? `${fmtProb(lo)}–${fmtProb(hi)}` : `Under ${fmtProb(hi)}`;
}

/**
 * The model's backtest, first: every 2024–26 jobs, CPI and Fed release
 * replayed on Binance spot and Phoenix's mark, the ladder of isolated
 * leverages quoted by the model in this tree, scored on whether each level
 * was touched in the window. Quoted against touched per bucket, with n.
 */
function ModelBacktest() {
  const series = backtestSeries(MODEL_BACKTEST);
  const ref = series.find((x) => x.source === "reference")?.s;
  const px = series.find((x) => x.source === "phoenix")?.s;
  if (!ref) return null;
  const all = ref.event.all;
  const r = touchRatio(all);
  const pre = ref.byPeriod["before-2026"].event;
  const lev20 = ref.byLeverage.find((l) => l.leverage === 20);
  const label = (src: string) => MODEL_BACKTEST.sources[src as keyof typeof MODEL_BACKTEST.sources]?.label ?? src;
  return (
    <section className="panel" aria-labelledby="mb-h">
      <div className={s.btHead}>
        <span className="eyebrow">
          Backtest · {ref.releases} releases, {spanLabel(ref.span)} · model {MODEL_BACKTEST.model.version}
        </span>
        <h2 id="mb-h" className="h2">
          Quoted against touched, on two years of releases.
        </h2>
        <p className="small muted">
          Every jobs, CPI and Fed release since {spanLabel(ref.span).split(" – ")[0]} was replayed minute by minute. At each one the model quoted an
          isolated long and short at every leverage, and each level was checked against the price path through the 90-minute window. On{" "}
          {label("reference")} it expected{" "}
          <strong className="num">{all.expectedHits.toFixed(0)}</strong> touches across{" "}
          <span className="num">{all.n.toLocaleString("en-US")}</span> quotes and{" "}
          <strong className="num">{all.hits}</strong> happened
          {r !== null && all.ratioCi ? (
            <>
              {" "}
              (ratio <span className="num">{r.toFixed(2)}</span>, 95% interval <span className="num">{all.ratioCi[0].toFixed(2)}–{all.ratioCi[1].toFixed(2)}</span>)
            </>
          ) : null}
          . Before 2026, out of sample for the fitted jumps: <span className="num">{pre.hits}</span> touched,{" "}
          <span className="num">{pre.expectedHits.toFixed(0)}</span> expected.
          {lev20 ? (
            <>
              {" "}
              At 20x the model quoted <span className="num">{share(lev20.meanP)}</span> and <span className="num">{share(lev20.hitRate)}</span> of{" "}
              <span className="num">{lev20.n}</span> were touched.
            </>
          ) : null}
        </p>
      </div>
      <div className="table-scroll">
        <table className="table" style={{ minWidth: 520 }}>
          <caption className="tiny faint" style={{ captionSide: "bottom", textAlign: "left", paddingTop: 8 }}>
            Each cell: the mean quote, the share touched (95% interval, resampling whole releases), and n, the number of quotes in the bucket.
          </caption>
          <thead>
            <tr>
              <th scope="col">Quoted odds</th>
              <th scope="col" className="r">
                {label("reference")}
              </th>
              {px ? (
                <th scope="col" className="r">
                  {label("phoenix")}
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {ref.event.all.buckets
              .filter((b) => b.n > 0)
              .map((b) => (
                <tr key={b.lo}>
                  <th scope="row" className="num">
                    {Math.round(b.lo * 100)}–{Math.round(b.hi * 100)}%
                  </th>
                  <td className="r num">
                    <BucketCell b={b} />
                  </td>
                  {px ? (
                    <td className="r num">
                      <BucketCell b={px.event.all.buckets.find((x) => x.lo === b.lo)} />
                    </td>
                  ) : null}
                </tr>
              ))}
            <tr>
              <th scope="row">Release windows, all</th>
              <td className="r num">
                <SeriesCell s={ref} />
              </td>
              {px ? (
                <td className="r num">
                  <SeriesCell s={px} />
                </td>
              ) : null}
            </tr>
          </tbody>
        </table>
      </div>
      <p className={`tiny faint ${s.btFoot}`}>
        {label("reference")}: {ref.symbols.join(", ")}. {px ? `${label("phoenix")}: ${px.symbols.length} markets from each listing. ` : ""}
        Model {MODEL_VERSION}: Student-t windows, release jumps fitted per market and scaled for touches; v1 expected{" "}
        <span className="num">135</span> touches where <span className="num">102</span> happened, v2.0 <span className="num">68.5</span>.{" "}
        <a className="link" href={`${REPO}/blob/main/docs/BACKTEST.md`} target="_blank" rel="noreferrer">
          Method, data and every quote
        </a>
        .
      </p>
    </section>
  );
}

function BucketCell({ b }: { b: BacktestBucket | undefined }) {
  if (!b || !b.n) return <span className="faint">—</span>;
  return (
    <>
      {share(b.meanP)} → <strong>{share(b.hitRate)}</strong>{" "}
      <span className="faint">
        {b.ci && b.ci[1] > 0 ? `(${b.ci[0] > 0 ? share(b.ci[0]) : "0"}–${share(b.ci[1])}) ` : ""}n={b.n.toLocaleString("en-US")}
      </span>
    </>
  );
}

function SeriesCell({ s: x }: { s: BacktestSeries }) {
  const e = x.event.all;
  return (
    <>
      {e.hits} touched / {e.expectedHits.toFixed(1)} expected{" "}
      <span className="faint">n={e.n.toLocaleString("en-US")}</span>
    </>
  );
}

/** The live record's buckets as a table: the chart's points, with how many positions each holds. */
function LiveBuckets({ c }: { c: Calibration }) {
  const rows = c.buckets.filter((b) => b.n > 0);
  if (!rows.length) return null;
  return (
    <div className="table-scroll">
      <table className="table" style={{ minWidth: 360 }}>
        <thead>
          <tr>
            <th scope="col">Quoted</th>
            <th scope="col" className="r">
              Mean quote
            </th>
            <th scope="col" className="r">
              Touched
            </th>
            <th scope="col" className="r">
              n
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <tr key={b.lo}>
              <th scope="row" className="num">
                {bucketLabel(b.lo, b.hi)}
              </th>
              <td className="r num">{fmtProb(b.meanQuoted)}</td>
              <td className="r num">{share(b.touchedShare)}</td>
              <td className="r num">{b.n}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="tiny faint">
        Small buckets swing: with n under 30, one touch moves the share by several points. The backtest above is the larger sample.
      </p>
    </div>
  );
}

/** The 2026 touch study: release windows against quiet hours on Phoenix's own marks. */
function Backtest() {
  const rows = BACKTEST.rows;
  const two = pooled(rows, "2.00%");
  const lev20 = pooled(rows, "3.06%");
  const pct = (r: { hit: number; n: number }) => (!r.n ? "—" : r.hit === 0 ? `none of ${r.n}` : `${((r.hit / r.n) * 100).toFixed(r.hit / r.n < 0.1 ? 1 : 0)}%`);
  const ratio = two.quiet.hit ? (two.event.hit / two.event.n) / (two.quiet.hit / two.quiet.n) : null;
  return (
    <section className="panel" aria-labelledby="bt-h">
      <div className={s.btHead}>
        <span className="eyebrow">Touch study · {BACKTEST.releases} releases since Jan 2026</span>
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
        Kalshi Fed events. Method and fitted jump sizes: docs/MODEL.md. A backtest, not a live score: the live record starts with the first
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
            ? pts.map((b) => `Quoted ${fmtProb(b.meanQuoted)}, touched ${share(b.touchedShare)} of ${b.n}`).join("; ")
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
      <title>{`${bucketLabel(b.lo, b.hi)}: quoted ${fmtProb(b.meanQuoted)}, touched ${share(b.touchedShare)} (n=${b.n})`}</title>
    </circle>
  );
}
