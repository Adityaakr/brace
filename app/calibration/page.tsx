import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Countdown } from "../_components/Countdown";
import { SectionTabs } from "../_components/shell/SectionTabs";
import { BACKTEST_KIND_LABEL, type BacktestBucket, type BacktestSource, type RecentQuote } from "@/lib/backtest/dataset";
import { calibrationView, SOURCE_SHORT, type CalibrationView } from "@/lib/backtest/view";
import { BACKTEST, BACKTEST_KIND_LABEL as TOUCH_KIND_LABEL, pooled } from "../_lib/backtest";
import { REPO } from "../_lib/changelog";
import { getCalibration, getUpcoming } from "../_lib/data";
import { requestNow } from "../_lib/time";
import { fmtBrier, fmtDayEt, fmtMove, fmtProb } from "../_lib/format";
import type { Calibration, CalibrationBucket } from "../_lib/model";
import { fmtCi, RatioPlot, ReliabilityDiagram, share } from "./charts";
import { Legend, RadioTabs } from "../_components/charts/kit";
import { KIND_COLOR, KIND_SHORT, RecordChart } from "../_components/charts/RecordChart";
import { releasesIn, runningRecord } from "@/lib/backtest/proof-view";
import { CORE_KINDS } from "@/lib/backtest/releases";
import s from "./calibration.module.css";

export const metadata: Metadata = {
  title: "Accuracy: liq odds against what happened",
  description:
    "Brace's liquidation odds, backtested on every US CPI, jobs, Fed, PCE, GDP and PPI release since January 2023 across 40 markets, with reliability, baselines, out-of-sample periods and every quote. Plus the live record.",
};

const VIEW = calibrationView();
const DOCS = (path: string) => `${REPO}/blob/main/${path}`;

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
      <Overview v={VIEW} />
      <nav className={s.toc} aria-label="On this page">
        {[
          ["#reliability", "Reliability"],
          ["#baselines", "Against baselines"],
          ["#events", "By event"],
          ["#out-of-sample", "Out of sample"],
          ["#leverage", "By leverage"],
          ["#markets", "By market"],
          ["#latest", "Latest releases"],
          ["#live", "Live record"],
          ["#weak", "Where it is weak"],
          ["#method", "Method"],
        ].map(([href, text]) => (
          <a key={href} href={href} className="chip">
            {text}
          </a>
        ))}
      </nav>
      <ReliabilitySection v={VIEW} />
      <BaselineSection v={VIEW} />
      <KindsSection v={VIEW} />
      <SampleSection v={VIEW} />
      <LeverageSection v={VIEW} />
      <MarketsSection v={VIEW} />
      <Suspense fallback={<div className="card" style={{ minHeight: 360 }} aria-busy="true" />}>
        <Live />
      </Suspense>
      <WeakSection v={VIEW} />
      <TouchStudy />
      <MethodSection v={VIEW} />
    </div>
  );
}

const int = (x: number) => x.toLocaleString("en-US");
const monthYear = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) : "");

/** The headline: sample sizes first, then the score per source. */
function Overview({ v }: { v: CalibrationView }) {
  const t = v.totals;
  const ref = v.headline.find((h) => h.source === "reference");
  const px = v.headline.find((h) => h.source === "phoenix");
  return (
    <section className="panel" aria-labelledby="ov-h">
      <div className={s.btHead}>
        <span className="eyebrow">
          Backtest · {monthYear(t.from)} – {monthYear(t.to)} · model {t.model}
        </span>
        <h2 id="ov-h" className="h2">
          Quoted against touched, on {int(t.releases)} past releases.
        </h2>
        <p className="small muted">
          Every US CPI print, jobs report, Fed decision, PCE, GDP advance estimate and PPI since {monthYear(t.from)}, replayed on Binance spot and,
          since each listing, on Phoenix&apos;s own mark. Before each one the current model quoted isolated longs and shorts at every leverage,
          frozen 30 minutes before the print, and each level was checked against the 90-minute window&apos;s real path.
        </p>
        {ref ? (
          <p className={`small ${s.result}`}>
            CPI, jobs and Fed, the releases the live receipts score: on Binance spot ({ref.markets} markets),{" "}
            <strong className="num">{int(ref.hits)}</strong> touched against <strong className="num">{int(Math.round(ref.expected))}</strong> expected
            {ref.ratio !== null ? (
              <>
                {" "}
                (<span className="num">{ref.ratio.toFixed(2)}×</span>, 95% <span className="num">{fmtCi(ref.ratioCi)}</span>)
              </>
            ) : null}
            {px ? (
              <>
                ; on Phoenix&apos;s mark ({px.markets} markets), <strong className="num">{int(px.hits)}</strong> against{" "}
                <span className="num">{px.expected.toFixed(1)}</span>
                {px.ratio !== null ? (
                  <>
                    {" "}
                    (<span className="num">{px.ratio.toFixed(2)}×</span>, <span className="num">{fmtCi(px.ratioCi)}</span>)
                  </>
                ) : null}
              </>
            ) : null}
            .
          </p>
        ) : null}
        <p className="tiny faint">A backtest, not a live score: it never adds to the live record below. Modeled odds, scored after the fact.</p>
      </div>
      <dl className={`stats ${s.ovStats}`} style={{ "--cols": 4 } as React.CSSProperties}>
        <div className="stat">
          <dt>Release-window quotes</dt>
          <dd className="num">{int(t.eventQuotes)}</dd>
          <span className="stat-sub">{int(t.eventWindows)} windows · plus {int(t.quietQuotes)} quiet-control quotes</span>
        </div>
        <div className="stat">
          <dt>Releases</dt>
          <dd className="num">{int(t.releases)}</dd>
          <span className="stat-sub">{t.kinds} kinds · CPI, jobs, Fed, PCE, GDP, PPI</span>
        </div>
        <div className="stat">
          <dt>Markets</dt>
          <dd className="num">{t.markets}</dd>
          <span className="stat-sub">
            {ref ? `${ref.markets} on Binance spot` : ""}
            {px ? ` · ${px.markets} on Phoenix's mark` : ""}
          </span>
        </div>
        <div className="stat">
          <dt>Touched</dt>
          <dd className="num">{int(t.hits)}</dd>
          <span className="stat-sub">levels reached inside a release window</span>
        </div>
      </dl>
    </section>
  );
}

function SectionHead({ id, eyebrow, title, children }: { id: string; eyebrow: string; title: string; children?: React.ReactNode }) {
  return (
    <div className={s.secHead}>
      <span className="eyebrow">{eyebrow}</span>
      <h2 id={`${id}-h`} className="h2">
        {title}
      </h2>
      {children ? <div className="small muted">{children}</div> : null}
    </div>
  );
}

function ReliabilitySection({ v }: { v: CalibrationView }) {
  const series = v.reliability;
  const byLo = new Map<number, Partial<Record<BacktestSource, BacktestBucket>>>();
  for (const ser of series) for (const b of ser.points) byLo.set(b.lo, { ...byLo.get(b.lo), [ser.source]: b });
  const los = [...byLo.keys()].sort((a, b) => a - b);
  return (
    <section id="reliability" className={`card card-pad ${s.section}`} aria-labelledby="reliability-h">
      <SectionHead id="reliability" eyebrow="Reliability · CPI, jobs and Fed" title="Does 10% mean 10%?">
        Quotes grouped by size. A calibrated model sits on the diagonal: above it the levels were touched more often than quoted, below it less.
        Each bar is the bucket&apos;s 95% interval; quotes inside one release share one price path, so intervals resample whole releases.
      </SectionHead>
      <div className={s.relGrid}>
        <ReliabilityDiagram series={series} id="rel-bt" />
        <div className="table-scroll">
          <table className={`table ${s.tight} ${s.nowrap}`} style={{ minWidth: 340 }}>
            <caption className={`tiny faint ${s.cap}`}>Each cell: mean quote → share touched, then its 95% interval and n, the quotes in the bucket.</caption>
            <thead>
              <tr>
                <th scope="col">Quoted</th>
                {series.map((ser) => (
                  <th key={ser.source} scope="col" className="r">
                    {SOURCE_SHORT[ser.source]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {los.map((lo) => {
                const row = byLo.get(lo)!;
                const any = Object.values(row)[0]!;
                return (
                  <tr key={lo}>
                    <th scope="row" className="num">
                      {lo === 0 ? `under ${edge(any.hi)}%` : `${edge(lo)}–${edge(any.hi)}%`}
                    </th>
                    {series.map((ser) => (
                      <td key={ser.source} className="r num">
                        <BucketCell b={row[ser.source]} />
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

/** A bucket edge in percent, without trailing zeros: 0.5, 1, 15. */
const edge = (x: number) => String(+(x * 100).toFixed(1));

function BucketCell({ b }: { b: BacktestBucket | undefined }) {
  if (!b || !b.n) return <span className="faint">—</span>;
  return (
    <span className={s.bucket}>
      <span>
        {fmtProb(b.meanP)} → <strong>{share(b.hitRate)}</strong>
      </span>
      <span className="tiny faint">
        {b.ci && b.ci[1] > 0 ? `${b.ci[0] > 0 ? share(b.ci[0]) : "0"}–${share(b.ci[1])} · ` : ""}n={int(b.n)}
      </span>
    </span>
  );
}

const BASELINE_LABEL = {
  leverage: {
    name: "Same market and leverage",
    what: "The share of quotes touched at the same market and leverage in every other release, later ones included: a hindsight table no live forecaster could have had.",
  },
  climatology: { name: "Base rate", what: "The share of all quotes touched in every other release." },
  noJump: { name: "No release jump", what: "The model's own quote without the release jump, as on a quiet day." },
} as const;

function BaselineTable({ rows }: { rows: CalibrationView["baselines"] }) {
  const d = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(4)}`;
  const Diff = ({ diff, ci }: { diff: number; ci: [number, number] | null }) => {
    const verdict = !ci ? null : ci[1] < 0 ? "model better" : ci[0] > 0 ? "baseline better" : "tie";
    return (
      <span className={s.bucket}>
        <span>
          {d(diff)} {verdict ? <span className="chip chip-mono" data-tone={verdict === "model better" ? "accent" : undefined}>{verdict}</span> : null}
        </span>
        <span className="tiny faint">{ci ? `${d(ci[0])} to ${d(ci[1])}` : "no interval"}</span>
      </span>
    );
  };
  return (
    <div className="table-scroll">
      <table className={`table ${s.tight} ${s.nowrap}`} style={{ minWidth: 760 }}>
        <thead>
          <tr>
            <th scope="col">Baseline</th>
            <th scope="col">Source</th>
            <th scope="col" className="r">
              Brier, model / baseline
            </th>
            <th scope="col" className="r">
              Model − baseline (95%)
            </th>
            <th scope="col" className="r">
              Log loss, model / baseline
            </th>
            <th scope="col" className="r">
              Model − baseline (95%)
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.tier}-${r.source}-${r.key}`}>
              <th scope="row">
                <strong>{BASELINE_LABEL[r.key].name}</strong>
              </th>
              <td className="small">
                {SOURCE_SHORT[r.source]}
                <span className={`tiny faint ${s.block}`}>n={int(r.n)}</span>
              </td>
              <td className="r num">
                {r.model.brier.toFixed(4)} <span className="faint">/ {r.baseline.brier.toFixed(4)}</span>
              </td>
              <td className="r num">
                <Diff diff={r.model.brier - r.baseline.brier} ci={r.brierDiffCi} />
              </td>
              <td className="r num">
                {r.model.logLoss.toFixed(4)} <span className="faint">/ {r.baseline.logLoss.toFixed(4)}</span>
              </td>
              <td className="r num">
                <Diff diff={r.model.logLoss - r.baseline.logLoss} ci={r.logLossDiffCi} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BaselineSection({ v }: { v: CalibrationView }) {
  const core = v.baselines.filter((r) => r.tier === "core");
  const second = v.baselines.filter((r) => r.tier === "second");
  if (!core.length) return null;
  return (
    <section id="baselines" className={`card card-pad ${s.section}`} aria-labelledby="baselines-h">
      <SectionHead id="baselines" eyebrow="Against simple baselines · CPI, jobs and Fed" title="Better than a lookup table?">
        The same release-window quotes, scored against three naive forecasts, each built leave-one-release-out so it never sees the release it
        forecasts. Lower Brier and log loss are better. A difference whose 95% interval sits wholly below zero favours the model; one that
        straddles zero is a tie.
      </SectionHead>
      <dl className={s.defs}>
        {(["leverage", "climatology", "noJump"] as const).map((k) => (
          <div key={k}>
            <dt>{BASELINE_LABEL[k].name}</dt>
            <dd className="small muted">{BASELINE_LABEL[k].what}</dd>
          </div>
        ))}
      </dl>
      <BaselineTable rows={core} />
      {second.length ? (
        <details className={s.more}>
          <summary>PCE, GDP and PPI against the same baselines</summary>
          <BaselineTable rows={second} />
        </details>
      ) : null}
      <p className="tiny faint">
        Log loss clamps each forecast to 0.01%–99.99%, as the live receipts do, so a 0% quote that was touched costs a finite amount. Intervals
        resample whole releases, pairing the model and the baseline on the same draws.
      </p>
    </section>
  );
}

function KindsSection({ v }: { v: CalibrationView }) {
  const core = v.kinds.filter((k) => k.tier === "core");
  const second = v.kinds.filter((k) => k.tier === "second");
  return (
    <section id="events" className={`card card-pad ${s.section}`} aria-labelledby="events-h">
      <SectionHead id="events" eyebrow="By event" title="Touched against expected, per release type.">
        1× is calibrated; right of the line the levels were touched more often than quoted. CPI, jobs and Fed use jumps fitted from 2026&apos;s
        releases; PCE and GDP use the engine&apos;s prior jumps, and PPI (not on the live slate) the engine&apos;s generic release jump.
      </SectionHead>
      <RatioPlot rows={core} label="Touched over expected by release type, CPI, jobs and Fed" />
      {second.length ? (
        <>
          <h3 className={s.subHead}>Second-tier prints</h3>
          <RatioPlot rows={second} label="Touched over expected, PCE, GDP and PPI" />
        </>
      ) : null}
    </section>
  );
}

function SampleSection({ v }: { v: CalibrationView }) {
  return (
    <section id="out-of-sample" className={`card card-pad ${s.section}`} aria-labelledby="out-of-sample-h">
      <SectionHead id="out-of-sample" eyebrow="Out of sample · CPI, jobs and Fed" title="Before and after the model saw the data.">
        v2&apos;s release jumps were fitted on 2026&apos;s releases, and the ×1.3 touch factor was chosen on December 2024 – November 2026 windows.
        Releases before December 2024 informed neither, so they are the clean test.
      </SectionHead>
      <RatioPlot rows={v.samples} label="Touched over expected by period" />
      <h3 className={s.subHead}>Through time</h3>
      <ThroughTime />
      <h3 className={s.subHead}>By year</h3>
      <RatioPlot rows={v.years} label="Touched over expected by year" />
    </section>
  );
}

/** Touched against expected, running release by release, per price source (the fit periods shaded). */
function ThroughTime() {
  const kinds = [...CORE_KINDS];
  return (
    <div className={s.through}>
      <Legend
        items={[
          { label: "Levels touched", color: "var(--accent-hi)", shape: "area" },
          { label: "Touches expected", color: "rgb(var(--ink-rgb) / 0.62)", shape: "dash" },
          { label: "More touched than expected", color: "var(--danger)", shape: "bar" },
          { label: "Fewer", color: "rgb(var(--accent-rgb) / 0.55)", shape: "bar" },
          ...kinds.map((k) => ({ label: KIND_SHORT[k], color: KIND_COLOR[k], shape: "dot" as const })),
        ]}
      />
      <RadioTabs
        name="cal-record"
        label="Price source"
        tabs={(["reference", "phoenix"] as const)
          .filter((src) => releasesIn("core", src).length > 1)
          .map((src) => ({ key: src, label: SOURCE_SHORT[src], panel: <RecordChart points={runningRecord(releasesIn("core", src))} id={`cal-rec-${src}`} kinds={kinds} /> }))}
      />
    </div>
  );
}

function LeverageSection({ v }: { v: CalibrationView }) {
  const levels = [...new Set(v.leverage.map((l) => l.leverage))].sort((a, b) => a - b);
  const sources = (["reference", "phoenix"] as const).filter((src) => v.leverage.some((l) => l.source === src));
  return (
    <section id="leverage" className={`card card-pad ${s.section}`} aria-labelledby="leverage-h">
      <SectionHead id="leverage" eyebrow="By leverage · CPI, jobs and Fed" title="5x, 10x, 20x and up.">
        Longs and shorts together, every market quoted up to its own maximum. Low leverage sits far from liquidation and is almost never
        touched in 90 minutes; the odds that matter start where the level comes within a few percent.
      </SectionHead>
      <div className="table-scroll">
        <table className={`table ${s.tight} ${s.nowrap}`} style={{ minWidth: 560 }}>
          <thead>
            <tr>
              <th scope="col">Leverage</th>
              {sources.map((src) => (
                <th key={src} scope="col" className="r">
                  {SOURCE_SHORT[src]}: quoted → touched (95%)
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {levels.map((lev) => (
              <tr key={lev}>
                <th scope="row" className="num">
                  {lev}x
                </th>
                {sources.map((src) => {
                  const l = v.leverage.find((x) => x.source === src && x.leverage === lev);
                  return (
                    <td key={src} className="r num">
                      {l ? (
                        <>
                          {fmtProb(l.meanP)} → <strong>{share(l.hitRate)}</strong>{" "}
                          <span className="faint">
                            {l.ci && l.ci[1] > 0 ? `(${l.ci[0] > 0 ? share(l.ci[0]) : "0"}–${share(l.ci[1])}) ` : ""}
                            {int(l.hits)}/{int(l.n)}
                            {l.markets ? ` · ${l.markets} mkts` : ""}
                          </span>
                        </>
                      ) : (
                        <span className="faint">—</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="tiny faint">Maintenance is half the tier-1 initial margin (Phoenix&apos;s current rule), so a market&apos;s top tier sits closest to liquidation.</p>
    </section>
  );
}

function MarketsTable({ rows, caption }: { rows: CalibrationView["markets"]; caption: string }) {
  return (
    <div className="table-scroll">
      <table className={`table ${s.tight} ${s.nowrap}`} style={{ minWidth: 700 }}>
        <caption className={`tiny faint ${s.cap}`}>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Market</th>
            <th scope="col">Source</th>
            <th scope="col" className="r">
              Max
            </th>
            <th scope="col" className="r">
              Releases
            </th>
            <th scope="col" className="r">
              Quotes ≥1%
            </th>
            <th scope="col" className="r">
              Touched / expected
            </th>
            <th scope="col" className="r">
              Ratio (95%)
            </th>
            <th scope="col" className="r">
              Quiet, touched / expected
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.key}>
              <th scope="row">
                <strong>{m.symbol}</strong>
                {m.from ? <span className="tiny faint"> · from {monthYear(m.from)}</span> : null}
              </th>
              <td className="small">{SOURCE_SHORT[m.source]}</td>
              <td className="r num">{m.maxLeverage ? `${m.maxLeverage}x` : "—"}</td>
              <td className="r num">{m.releases}</td>
              <td className="r num">{m.informative ? int(m.informative.n) : "—"}</td>
              <td className="r num">
                {int(m.hits)} / {m.expected.toFixed(1)}
              </td>
              <td className="r num">
                {m.ratio === null || m.expected < 1 ? (
                  <span className="faint">too few to tell</span>
                ) : (
                  <>
                    {m.ratio.toFixed(2)}× <span className="faint">({fmtCi(m.ratioCi)})</span>
                  </>
                )}
              </td>
              <td className="r num">{m.quiet ? `${int(m.quiet.hits)} / ${m.quiet.expected.toFixed(1)}` : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MarketsSection({ v }: { v: CalibrationView }) {
  const top = v.markets.filter((m) => (m.informative?.n ?? 0) > 0).slice(0, 12);
  return (
    <section id="markets" className={`card card-pad ${s.section}`} aria-labelledby="markets-h">
      <SectionHead id="markets" eyebrow="By market · CPI, jobs and Fed" title={`${v.totals.markets} markets, each from its first day of data.`}>
        Every Phoenix crypto market with a matching Binance USDT pair, from January 2023 or the pair&apos;s listing, and every market scored on
        Phoenix&apos;s own mark since its listing. Markets with few quotes above 1% have wide intervals: read the release count first.
      </SectionHead>
      <MarketsTable rows={top} caption="The 12 markets with the most quotes of 1% or more." />
      <details className={s.more}>
        <summary>All {v.markets.length} market and source rows</summary>
        <MarketsTable rows={v.markets} caption="Sorted by quotes of 1% or more, then by quotes." />
      </details>
    </section>
  );
}

function QuoteCell({ q }: { q: RecentQuote | undefined }) {
  if (!q) return <span className="faint">—</span>;
  return (
    <span className={s.qCell}>
      {fmtProb(q.p)}{" "}
      <span className="chip chip-mono" data-tone={q.hit ? "accent" : undefined}>
        {q.hit ? "touched" : "not touched"}
      </span>
    </span>
  );
}

/** The latest releases, quote against outcome, with the public candles each was checked on. Receipt links where a live receipt exists. */
function LatestSection({ v, receipts }: { v: CalibrationView; receipts: Set<string> }) {
  const rel = v.recent.slice(0, 8);
  if (!rel.length) return null;
  return (
    <section id="latest" className={`card card-pad ${s.section}`} aria-labelledby="latest-h">
      <SectionHead id="latest" eyebrow="Latest releases" title="Recent predictions against outcomes.">
        The eight most recent replayed releases: BTC, ETH and SOL at 20x and at each market&apos;s top tier, the window&apos;s worst move each way
        from the quote&apos;s open, and the public candles it was checked on. Phoenix&apos;s mark where it was scored there, else Binance spot.
      </SectionHead>
      <div className="table-scroll">
        <table className={`table ${s.tight} ${s.nowrap}`} style={{ minWidth: 860 }}>
          <thead>
            <tr>
              <th scope="col">Release</th>
              <th scope="col">Market</th>
              <th scope="col" className="r">
                Low / high vs open
              </th>
              <th scope="col" className="r">
                20x long
              </th>
              <th scope="col" className="r">
                20x short
              </th>
              <th scope="col" className="r">
                Top tier, long / short
              </th>
              <th scope="col" className="r">
                Data
              </th>
            </tr>
          </thead>
          <tbody>
            {rel.flatMap((r) =>
              r.markets.map((m, i) => {
                const slug = r.id.replace(/^fomc-/, "fed-");
                return (
                  <tr key={`${r.id}-${m.symbol}`} className={i === 0 ? s.groupStart : undefined}>
                    {i === 0 ? (
                      <th scope="rowgroup" rowSpan={r.markets.length} className={s.relCell}>
                        <strong>{BACKTEST_KIND_LABEL[r.kind]}</strong>
                        <span className={`tiny faint ${s.block}`}>{fmtDayEt(r.at)}, {new Date(r.at).getUTCFullYear()}</span>
                        {r.also ? <span className={`tiny faint ${s.block}`}>with {r.also}</span> : null}
                        {receipts.has(slug) ? (
                          <Link href={`/r/${slug}`} className={`tiny link ${s.block}`}>
                            Live receipt
                          </Link>
                        ) : null}
                      </th>
                    ) : null}
                    <td>
                      <strong>{m.symbol}</strong> <span className="tiny faint">{m.source === "phoenix" ? "mark" : "spot"}</span>
                    </td>
                    <td className="r num">
                      {fmtMove(m.low / m.open - 1)} <span className="faint">/ {fmtMove(m.high / m.open - 1)}</span>
                    </td>
                    <td className="r num">
                      <QuoteCell q={m.at20?.long} />
                    </td>
                    <td className="r num">
                      <QuoteCell q={m.at20?.short} />
                    </td>
                    <td className="r num">
                      <span className="faint">{m.top.leverage}x</span> {fmtProb(m.top.long.p)}
                      {m.top.long.hit ? "✓" : ""} / {fmtProb(m.top.short.p)}
                      {m.top.short.hit ? "✓" : ""}
                    </td>
                    <td className="r">
                      <a className="tiny link" href={m.data} target="_blank" rel="noreferrer">
                        Candles
                      </a>
                    </td>
                  </tr>
                );
              }),
            )}
          </tbody>
        </table>
      </div>
      <p className="tiny faint">
        ✓ marks a top-tier level that was touched. Every quote of every release is in{" "}
        <a className="link" href={DOCS("docs/calibration/backtest-quotes.csv")} target="_blank" rel="noreferrer">
          backtest-quotes.csv
        </a>
        .
      </p>
    </section>
  );
}

function WeakSection({ v }: { v: CalibrationView }) {
  const excluded = v.excluded;
  return (
    <section id="weak" className={`card card-pad ${s.section}`} aria-labelledby="weak-h">
      <SectionHead id="weak" eyebrow="Honest limits" title="Where the model is weak.">
        Each point below is read off the backtest and appears only while the numbers show it.
      </SectionHead>
      <ul className={s.weak}>
        {v.weak.map((w) => (
          <li key={w.key}>
            <strong>{w.title}</strong>
            <span className="small muted">{w.body}</span>
          </li>
        ))}
      </ul>
      <h3 className={s.subHead}>Not covered yet</h3>
      <ul className={s.weak}>
        {v.gaps.map((g) => (
          <li key={g.key}>
            <strong>{g.title}</strong>
            <span className="small muted">{g.body}</span>
          </li>
        ))}
        {excluded ? (
          <li>
            <strong>Windows left out</strong>
            <span className="small muted">
              {(["reference", "phoenix"] as const)
                .filter((src) => excluded[src])
                .map(
                  (src) =>
                    `${SOURCE_SHORT[src]}: ${Object.entries(excluded[src]!)
                      .sort((a, b) => b[1] - a[1])
                      .map(([why, n]) => `${int(n)} ${why}`)
                      .join(", ")}`,
                )
                .join(". ")}
              . Each one is listed with its reason in{" "}
              <a className="link" href={DOCS("docs/calibration/backtest-excluded.txt")} target="_blank" rel="noreferrer">
                backtest-excluded.txt
              </a>
              .
            </span>
          </li>
        ) : null}
      </ul>
    </section>
  );
}

function MethodSection({ v }: { v: CalibrationView }) {
  return (
    <section id="method" className={`card card-pad ${s.section} ${s.method}`} aria-labelledby="method-h">
      <h2 id="method-h" className="h2">
        How scoring works
      </h2>
      <ul className="small muted">
        <li>Quotes are frozen 30 minutes before the release; nothing is re-quoted after it.</li>
        <li>A position counts as touched if the most adverse price inside the 90-minute window reaches its liquidation level.</li>
        <li>
          Binance spot (1-minute klines) and Phoenix&apos;s mark (15-minute candles, whose highs and lows are the 1-minute extremes) are scored apart
          and never pooled. Spot wicks a little wider than an index mark.
        </li>
        <li>
          Quiet control: the same clock window 5–9 days earlier, on a weekday with no scheduled release, quoted with the quiet model. It checks the
          diffusion half of the model.
        </li>
        <li>Brier score is the mean squared error of the quotes against outcomes: lower is better, and always quoting 50% scores 0.25.</li>
        <li>Release dates come from BLS, BEA and the Federal Reserve; each release minute&apos;s BTC volatility spike is in backtest.json, so a wrong date would show.</li>
      </ul>
      <h3 className={s.subHead}>Reproduce it</h3>
      <pre className={s.code}>
        <code>{`pnpm backtest --windows   # offline: re-quote the committed windows with this tree's model, rescore
pnpm backtest --offline   # rebuild every file from the on-disk cache
pnpm backtest             # fetch the public candles (Binance, Phoenix), cached by URL`}</code>
      </pre>
      <p className="small muted">
        Data through {v.totals.dataThrough ? fmtDayEt(v.totals.dataThrough) : "the last release"}, scored with model {v.totals.model}.{" "}
        <a className="link" href={DOCS("docs/BACKTEST.md")} target="_blank" rel="noreferrer">
          Method and results
        </a>
        ,{" "}
        <a className="link" href={DOCS("docs/calibration/backtest-windows.csv")} target="_blank" rel="noreferrer">
          every window
        </a>
        ,{" "}
        <a className="link" href={DOCS("docs/calibration/backtest-quotes.csv")} target="_blank" rel="noreferrer">
          every quote
        </a>
        ,{" "}
        <a className="link" href={DOCS("docs/calibration/backtest.json")} target="_blank" rel="noreferrer">
          the scores
        </a>
        . A test (lib/backtest/view.test.ts) recounts every number on this page from the quotes file.
      </p>
    </section>
  );
}

// ---------- The live record ----------

const WINDOW_BEFORE_MS = 30 * 60_000;
const WINDOW_AFTER_MS = 60 * 60_000;

function bucketLabel(lo: number, hi: number): string {
  return lo > 0 ? `${fmtProb(lo)}–${fmtProb(hi)}` : `Under ${fmtProb(hi)}`;
}

async function Live() {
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
  const receipts = new Set(data.events.filter((e) => e.state === "settled").map((e) => e.slug));
  const next = upcoming[0];
  return (
    <>
      <LatestSection v={VIEW} receipts={receipts} />
      <div id="live" className={s.liveAnchor} />
      {data.totalPositions > 0 ? (
        <section className={`card card-pad ${s.chartCard}`} aria-labelledby="rel-h">
          <div className="section-head">
            <div className="stack" style={{ "--gap": "4px" } as React.CSSProperties}>
              <span className="eyebrow">Live record</span>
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

      <section className="card card-pad" aria-labelledby="ev-h">
        <div className="section-head">
          <h2 id="ev-h" className="h2">
            Live events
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
    <circle cx={cx} cy={cy} r={r} className={s.livePt}>
      <title>{`${bucketLabel(b.lo, b.hi)}: quoted ${fmtProb(b.meanQuoted)}, touched ${share(b.touchedShare)} (n=${b.n})`}</title>
    </circle>
  );
}

/** The 2026 touch study (the first backtest): fixed distances on Phoenix's 1-minute marks, release windows against quiet hours. */
function TouchStudy() {
  const rows = BACKTEST.rows;
  const two = pooled(rows, "2.00%");
  const lev20 = pooled(rows, "3.06%");
  const pct = (r: { hit: number; n: number }) => (!r.n ? "—" : r.hit === 0 ? `none of ${r.n}` : `${((r.hit / r.n) * 100).toFixed(r.hit / r.n < 0.1 ? 1 : 0)}%`);
  return (
    <details className={`card card-pad ${s.section} ${s.study}`}>
      <summary>
        <span className="eyebrow">Touch study · {BACKTEST.releases} releases, 2026</span>
        <span className="h2">The first backtest: fixed distances on Phoenix&apos;s 1-minute mark.</span>
      </summary>
      <p className="small muted">
        Before the model backtest above, Brace counted how often Phoenix&apos;s own 1-minute mark reached a fixed distance in 2026&apos;s jobs, CPI and Fed
        windows, against the same window a week earlier. A level 2% away was touched in{" "}
        <strong className="num">
          {two.event.hit}/{two.event.n}
        </strong>{" "}
        release windows ({pct(two.event)}) and{" "}
        <span className="num">
          {two.quiet.hit}/{two.quiet.n}
        </span>{" "}
        quiet ones ({pct(two.quiet)}); a 20x isolated liquidation, 3.06% away,{" "}
        <span className="num">
          {lev20.event.hit}/{lev20.event.n}
        </span>{" "}
        and{" "}
        <span className="num">
          {lev20.quiet.hit}/{lev20.quiet.n}
        </span>
        .
      </p>
      <div className="table-scroll">
        <table className={`table ${s.tight}`} style={{ minWidth: 560 }}>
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
                    <strong>{r.symbol}</strong> <span className="muted">{TOUCH_KIND_LABEL[r.kind]}</span>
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
      <p className="tiny faint">
        Source: Phoenix 1-minute mark candles, {fmtDayEt(BACKTEST.since)} to {fmtDayEt(BACKTEST.asOf)}; method and fitted jump sizes in docs/MODEL.md.
      </p>
    </details>
  );
}

