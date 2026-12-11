/**
 * /proof's backtest board, in the spirit of a strategy tester: the running
 * record release by release, the metric panel, BTC/ETH/SOL at every release
 * against their 20x liquidation levels, market × release-type calibration,
 * the worst misses either way, and the live receipts on their timeline.
 * Server-rendered from the committed backtest (docs/calibration/proof.json and
 * backtest.json); no client JS, fixed heights, nothing shifts when it paints.
 */
import Link from "next/link";
import { Suspense } from "react";
import { RadioTabs, Legend } from "../charts/kit";
import { KIND_COLOR, KIND_SHORT, RecordChart } from "../charts/RecordChart";
import { ReleasePathChart } from "../charts/ReleasePathChart";
import { BACKTEST, ratio, spanLabel } from "@/lib/backtest/dataset";
import { CHART_SOURCES, PROOF_LEVERAGE, PROOF_MARKETS, type Cell, type Miss, type ProofWindow } from "@/lib/backtest/proof";
import { heatStep, metricGroups, PROOF, releasesIn, releaseStats, runningRecord, SCOPE_LABEL, type Metric, type Scope } from "@/lib/backtest/proof-view";
import { ALL_KINDS, CORE_KINDS, type BacktestKind } from "@/lib/backtest/releases";
import { REPO } from "../../_lib/changelog";
import { fmtProb } from "../../_lib/format";
import { ReceiptsTimeline } from "./ReceiptsTimeline";
import b from "./board.module.css";

const int = (x: number) => Math.round(x).toLocaleString("en-US");
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const runDay = day(BACKTEST.asOf);
const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;
const SOURCE_NAME = { reference: "Binance spot", phoenix: "Phoenix mark" } as const;
const GITHUB = (path: string) => `${REPO}/blob/main/${path}`;

/** The line under every panel title: source, window, period, model, run. */
function SourceLine({ children }: { children?: React.ReactNode }) {
  const ref = BACKTEST.series.reference;
  return (
    <p className={b.source}>
      <span>Binance spot 1-minute klines</span>
      <span>T−30 to T+60 min around each release</span>
      <span>{spanLabel(ref.span)}</span>
      <span>model {BACKTEST.model.version}</span>
      <span>backtest run {runDay}</span>
      {children}
    </p>
  );
}

export function BacktestBoard() {
  const ref = BACKTEST.series.reference;
  const px = BACKTEST.series.phoenix;
  const e = ref.event.all;
  const pre = ref.bySample?.["pre-fit"]?.event;
  const tiles: { label: string; value: string; sub: string; tone?: "over" | "ok" }[] = [
    { label: "Releases", value: int(ref.releases), sub: "CPI, jobs, Fed" },
    { label: "Quotes", value: int(e.n), sub: `${ref.symbols.length} markets` },
    { label: "Touched", value: int(e.hits), sub: "liq levels reached" },
    { label: "Expected", value: int(e.expectedHits), sub: "sum of the quotes" },
    { label: "Touched ÷ expected", value: `${ratio(e)!.toFixed(2)}×`, sub: e.ratioCi ? `95% ${e.ratioCi[0].toFixed(2)}–${e.ratioCi[1].toFixed(2)}` : "", tone: e.ratioCi && e.ratioCi[0] > 1 ? "over" : "ok" },
    { label: "Brier", value: e.brier!.toFixed(4), sub: "lower is better" },
    ...(pre?.n ? [{ label: "Out of sample", value: `${ratio(pre)!.toFixed(2)}×`, sub: "2023 – Nov 2024", tone: (pre.ratioCi && pre.ratioCi[0] > 1 ? "over" : "ok") as "over" | "ok" }] : []),
    ...(px?.event.all.n ? [{ label: "On Phoenix's mark", value: `${ratio(px.event.all)!.toFixed(2)}×`, sub: `${int(px.event.all.hits)} vs ${px.event.all.expectedHits.toFixed(1)}, ${px.releases} releases` }] : []),
  ];
  return (
    <div className={b.board}>
      <dl className={b.ticker} aria-label="Backtest headline, Binance spot, CPI, jobs and Fed">
        {tiles.map((t) => (
          <div key={t.label} data-tone={t.tone}>
            <dt>{t.label}</dt>
            <dd className="num">{t.value}</dd>
            <span className="num">{t.sub}</span>
          </div>
        ))}
      </dl>

      <section className={`panel ${b.panel}`} aria-labelledby="bt-record-h">
        <header className={b.panelHead}>
          <div>
            <h3 id="bt-record-h">Every release, scored like a trade</h3>
            <p className="small muted">
              Before each release the model quoted every isolated long and short, 2x up to each market&apos;s max; afterwards each liquidation level was checked against the real
              path. The solid line counts levels touched, the dashed line the touches the quotes expected. Above the dashed line the model understated the risk.
            </p>
          </div>
        </header>
        <RadioTabs
          name="bt-scope"
          label="Releases"
          tabs={(["core", "all"] as Scope[]).map((scope) => ({ key: scope, label: SCOPE_LABEL[scope], panel: <RecordPanel scope={scope} /> }))}
        />
        <SourceLine />
      </section>

      <section className={`panel ${b.panel}`} aria-labelledby="bt-metrics-h">
        <header className={b.panelHead}>
          <div>
            <h3 id="bt-metrics-h">Performance summary</h3>
            <p className="small muted">CPI, jobs and Fed releases, the ones live receipts score. Two price sources, scored apart and never pooled. Intervals are 95%, resampling whole releases.</p>
          </div>
        </header>
        <MetricPanel />
      </section>

      <section className={`panel ${b.panel}`} aria-labelledby="bt-paths-h">
        <header className={b.panelHead}>
          <div>
            <h3 id="bt-paths-h">BTC, ETH and SOL at every release</h3>
            <p className="small muted">
              Each mark is one release (all six types). Red is a release whose 90-minute window reached the {PROOF_LEVERAGE}x liquidation price on either side; the bottom pane
              shows what the model quoted for those positions half an hour before.
            </p>
          </div>
        </header>
        <RadioTabs
          name="bt-market"
          label="Market"
          defaultIndex={PROOF_MARKETS.indexOf("SOL")}
          tabs={PROOF_MARKETS.map((sym) => ({ key: sym, label: sym, panel: <MarketPanel symbol={sym} /> }))}
        />
        <SourceLine />
      </section>

      <div className={b.split}>
        <section className={`panel ${b.panel}`} aria-labelledby="bt-heat-h">
          <header className={b.panelHead}>
            <div>
              <h3 id="bt-heat-h">Market × release type</h3>
              <p className="small muted">Touched ÷ expected for every market and release type. Red: touched more than quoted; violet: less. Strong colour only where the interval excludes 1×.</p>
            </div>
          </header>
          <HeatGrid />
        </section>
        <section className={`panel ${b.panel}`} aria-labelledby="bt-miss-h">
          <header className={b.panelHead}>
            <div>
              <h3 id="bt-miss-h">Worst misses, both ways</h3>
              <p className="small muted">One market through one release. Each links to the public candles it was scored on.</p>
            </div>
          </header>
          <Misses />
        </section>
      </div>

      <section className={`panel ${b.panel}`} aria-labelledby="bt-live-h">
        <header className={b.panelHead}>
          <div>
            <h3 id="bt-live-h">Live receipts</h3>
            <p className="small muted">
              The backtest never adds to this record. An hour before each release Brace freezes the liq odds of every open Phoenix position and writes their SHA-256 to Solana;
              when the window closes it scores them against Phoenix&apos;s mark.
            </p>
          </div>
          <Link href="/receipts" className="btn btn-sm">
            All receipts
          </Link>
        </header>
        <Suspense fallback={<div className={b.timelineWait} aria-busy="true" />}>
          <ReceiptsTimeline />
        </Suspense>
      </section>

      <p className={`small muted ${b.method}`}>
        A backtest, not live results: modeled odds, frozen 30 minutes before each print, scored after it. Method and limits in{" "}
        <a href={GITHUB("docs/BACKTEST.md")} className="link">
          docs/BACKTEST.md
        </a>
        ; every quote in{" "}
        <a href={GITHUB("docs/calibration/backtest-quotes.csv")} className="link">
          backtest-quotes.csv
        </a>{" "}
        and every window in{" "}
        <a href={GITHUB("docs/calibration/backtest-windows.csv")} className="link">
          backtest-windows.csv
        </a>
        ; reliability, leverage and per-market detail on{" "}
        <Link href="/calibration" className="link">
          Accuracy
        </Link>
        .
      </p>
    </div>
  );
}

/* ---------- Running record and release statistics ---------- */

function RecordPanel({ scope }: { scope: Scope }) {
  const rel = releasesIn(scope);
  const pts = runningRecord(rel);
  const st = releaseStats(rel);
  const kinds = (scope === "core" ? CORE_KINDS : ALL_KINDS).filter((k) => rel.some((r) => r.kind === k));
  const share = (n: number) => pct(n / st.releases, 0);
  const relLabel = (r: typeof st.worst) => (r ? `${KIND_SHORT[r.kind]}, ${day(r.at)}` : "—");
  return (
    <div className={b.recordGrid}>
      <div className={b.chartCol}>
        <Legend
          items={[
            { label: "Levels touched", color: "var(--accent-hi)", shape: "area" },
            { label: "Touches expected", color: "rgb(var(--ink-rgb) / 0.62)", shape: "dash" },
            { label: "More touched than expected", color: "var(--danger)", shape: "bar" },
            { label: "Fewer", color: "rgb(var(--accent-rgb) / 0.55)", shape: "bar" },
            ...kinds.map((k) => ({ label: KIND_SHORT[k], color: KIND_COLOR[k], shape: "dot" as const })),
          ]}
        />
        <RecordChart points={pts} id={`rec-${scope}`} kinds={kinds} />
      </div>
      <dl className={b.kv} aria-label={`Release statistics, ${SCOPE_LABEL[scope]}`}>
        <KV k="Releases" v={int(st.releases)} />
        <KV k="Quotes" v={int(st.quotes)} />
        <KV k="With a liquidation touched" v={`${st.withTouch}`} sub={share(st.withTouch)} />
        <KV k="Touched more than expected" v={`${st.over}`} sub={share(st.over)} />
        <KV k="Longest run, more than expected" v={`${st.longestOver}`} sub="releases in a row" />
        <KV k="Longest run, at or under" v={`${st.longestUnder}`} sub="releases in a row" />
        <KV k="Median per release" v={`${st.medianHits} touched`} sub={`${st.medianExpected.toFixed(1)} expected`} />
        <KV k="Brier" v={st.brier !== null ? st.brier.toFixed(4) : "—"} />
        <KV k="Worst release" v={relLabel(st.worst)} sub={st.worst ? `${st.worst.hits} touched vs ${st.worst.expected.toFixed(1)}` : undefined} />
        <KV k="Most overstated" v={relLabel(st.calmest)} sub={st.calmest ? `${st.calmest.hits} touched vs ${st.calmest.expected.toFixed(1)}` : undefined} />
      </dl>
    </div>
  );
}

function KV({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return (
    <div>
      <dt>{k}</dt>
      <dd className="num">
        {v}
        {sub ? <span> {sub}</span> : null}
      </dd>
    </div>
  );
}

/* ---------- Metric panel ---------- */

function fmtMetric(m: Metric, x: { v: number | null; ci?: [number, number] | null; text?: string } | undefined): { main: string; ci?: string } {
  if (!x) return { main: "—" };
  if (m.kind === "text") return { main: x.text ?? "—" };
  const v = x.v;
  if (v === null || !Number.isFinite(v)) return { main: "—" };
  const signed = (n: number, d: number) => `${n < 0 ? "−" : "+"}${Math.abs(n).toFixed(d)}`;
  switch (m.kind) {
    case "int":
      return { main: int(v) };
    case "dec1":
      return { main: v.toFixed(1) };
    case "ratio":
      return { main: `${v.toFixed(2)}×`, ci: x.ci ? `${x.ci[0].toFixed(2)}–${x.ci[1].toFixed(2)}` : undefined };
    case "prob":
      return { main: pct(v, 2) };
    case "brier":
      return { main: v.toFixed(4), ci: x.ci ? `${x.ci[0].toFixed(4)}–${x.ci[1].toFixed(4)}` : undefined };
    case "loss":
      return { main: v.toFixed(4) };
    case "skill":
      return { main: `${signed(v * 100, 1)}%` };
    case "diff":
      return { main: signed(v, 5), ci: x.ci ? `${signed(x.ci[0], 5)} to ${signed(x.ci[1], 5)}` : undefined };
  }
}

function MetricPanel() {
  const groups = metricGroups();
  const srcs = CHART_SOURCES.filter((s) => BACKTEST.series[s]?.event.all.n);
  return (
    <div className={b.metrics}>
      {groups.map((g) => (
        <div key={g.key} className={b.metricGroup}>
          <table className={b.mt}>
            <caption>{g.title}</caption>
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Metric</span>
                </th>
                {srcs.map((s) => (
                  <th key={s} scope="col">
                    {SOURCE_NAME[s]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {g.rows.map((m) => (
                <tr key={m.key} data-key={m.key}>
                  <th scope="row">
                    {m.label}
                    {m.note ? <small>{m.note}</small> : null}
                  </th>
                  {srcs.map((s) => {
                    const f = fmtMetric(m, m.values[s]);
                    const off = m.kind === "ratio" && m.values[s]?.ci ? (m.values[s]!.ci![0] > 1 ? "over" : m.values[s]!.ci![1] < 1 ? "under" : undefined) : undefined;
                    return (
                      <td key={s} className="num" data-off={off} data-kind={m.kind}>
                        {f.main}
                        {f.ci ? <small>{f.ci}</small> : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

/* ---------- One market at every release ---------- */

function MarketPanel({ symbol }: { symbol: string }) {
  const ws = PROOF.windows[symbol] ?? [];
  const level = PROOF.ladder[symbol]?.find((l) => l.leverage === PROOF_LEVERAGE);
  if (!ws.length || !level) return <p className="small muted">No release windows for {symbol}.</p>;
  const longHits = ws.filter((w) => w.long?.hit).length;
  const shortHits = ws.filter((w) => w.short?.hit).length;
  const longExp = ws.reduce((a, w) => a + (w.long?.p ?? 0), 0);
  const shortExp = ws.reduce((a, w) => a + (w.short?.p ?? 0), 0);
  const drop = ws.reduce((m, w) => ((w.open - w.low) / w.open > (m.open - m.low) / m.open ? w : m));
  const rise = ws.reduce((m, w) => ((w.high - w.open) / w.open > (m.high - m.open) / m.open ? w : m));
  const big = ws.map((w) => Math.max((w.open - w.low) / w.open, (w.high - w.open) / w.open)).sort((a, c) => a - c);
  const med = big[Math.floor(big.length / 2)]!;
  const p90 = big[Math.floor(big.length * 0.9)]!;
  const label = (w: ProofWindow) => `${KIND_SHORT[w.kind]}, ${day(w.at)}`;
  const kinds = [...new Set(ws.map((w) => w.kind))] as BacktestKind[];
  return (
    <div className={b.recordGrid}>
      <div className={b.chartCol}>
        <Legend
          items={[
            { label: "Price at the window's open", color: "rgb(var(--ink-rgb) / 0.72)" },
            { label: "Reached a 20x liquidation", color: "var(--danger)", shape: "dot" },
            ...kinds.map((k) => ({ label: KIND_SHORT[k], color: KIND_COLOR[k], shape: "dot" as const })),
            { label: `${PROOF_LEVERAGE}x long, quoted`, color: "var(--accent-hi)", shape: "dot" },
            { label: `${PROOF_LEVERAGE}x short, quoted`, color: "var(--watch)", shape: "dot" },
          ]}
        />
        <ReleasePathChart symbol={symbol} windows={ws} level={level} id={`path-${symbol}`} leverage={PROOF_LEVERAGE} />
      </div>
      <dl className={b.kv} aria-label={`${symbol} release statistics`}>
        <KV k="Release windows" v={int(ws.length)} sub={`${day(ws[0]!.at)} – ${day(ws.at(-1)!.at)}`} />
        <KV k={`${PROOF_LEVERAGE}x long liquidates at`} v={`−${pct(level.long, 2)}`} />
        <KV k={`${PROOF_LEVERAGE}x long: touched / expected`} v={`${longHits} / ${longExp.toFixed(1)}`} sub={longExp ? `${(longHits / longExp).toFixed(2)}×` : undefined} />
        <KV k={`${PROOF_LEVERAGE}x short liquidates at`} v={`+${pct(level.short, 2)}`} />
        <KV k={`${PROOF_LEVERAGE}x short: touched / expected`} v={`${shortHits} / ${shortExp.toFixed(1)}`} sub={shortExp ? `${(shortHits / shortExp).toFixed(2)}×` : undefined} />
        <KV k="Median largest move" v={pct(med, 2)} sub={`1 in 10 above ${pct(p90, 2)}`} />
        <KV k="Largest drop" v={`−${pct((drop.open - drop.low) / drop.open, 2)}`} sub={label(drop)} />
        <KV k="Largest rise" v={`+${pct((rise.high - rise.open) / rise.open, 2)}`} sub={label(rise)} />
      </dl>
    </div>
  );
}

/* ---------- Market × release type ---------- */

function HeatCell({ c, sym, kind }: { c: Cell | undefined; sym: string; kind: BacktestKind }) {
  if (!c) return <td className={b.heatNone}>·</td>;
  const step = heatStep(c);
  const r = c.expected > 0 ? c.hits / c.expected : null;
  const title = `${sym}, ${KIND_SHORT[kind]}: ${c.hits} touched against ${c.expected.toFixed(1)} expected over ${c.releases} releases, ${int(c.n)} quotes${c.ratioCi ? `; 95% ${c.ratioCi[0].toFixed(2)}–${c.ratioCi[1].toFixed(2)}` : ""}`;
  return (
    <td className={`num ${b.heat}`} data-step={step} title={title}>
      {c.expected < 1 ? <span className="faint">{c.hits}/{c.expected.toFixed(1)}</span> : `${r!.toFixed(2)}×`}
    </td>
  );
}

function HeatTable({ symbols }: { symbols: string[] }) {
  return (
    <div className="table-scroll">
      <table className={b.heatTable}>
        <caption className="sr-only">Touched ÷ expected by market and release type, Binance spot</caption>
        <thead>
          <tr>
            <th scope="col">Market</th>
            {ALL_KINDS.map((k) => (
              <th key={k} scope="col">
                <i style={{ background: KIND_COLOR[k] }} aria-hidden="true" />
                {KIND_SHORT[k]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {symbols.map((sym) => (
            <tr key={sym}>
              <th scope="row">{sym}</th>
              {ALL_KINDS.map((k) => (
                <HeatCell key={k} c={PROOF.matrix.cells[sym]?.[k]} sym={sym} kind={k} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function HeatGrid() {
  const syms = PROOF.matrix.symbols;
  const top = syms.slice(0, 12);
  return (
    <div className={b.heatWrap}>
      <HeatTable symbols={top} />
      {syms.length > top.length ? (
        <details className={b.more}>
          <summary>All {syms.length} markets</summary>
          <HeatTable symbols={syms.slice(top.length)} />
        </details>
      ) : null}
      <div className={b.heatScale} aria-hidden="true">
        <span data-step="-3">¼×</span>
        <span data-step="-2">½×</span>
        <span data-step="-1">less</span>
        <span data-step="0">1×</span>
        <span data-step="1">more</span>
        <span data-step="2">2×</span>
        <span data-step="3">3×+</span>
      </div>
      <p className="tiny faint">Under one expected touch a ratio says nothing, so those cells show touched / expected. Binance spot, every release type, Jan 2023 – Dec 2026.</p>
    </div>
  );
}

/* ---------- Worst misses ---------- */

function MissTable({ rows, caption, kind }: { rows: Miss[]; caption: string; kind: "under" | "over" }) {
  return (
    <div>
      <h4 className={b.missHead}>{caption}</h4>
      <div className="table-scroll">
      <table className={b.missTable}>
        <thead>
          <tr>
            <th scope="col">Release</th>
            <th scope="col">Market</th>
            <th scope="col" className="r">
              Move
            </th>
            <th scope="col" className="r">
              Touched / expected
            </th>
            <th scope="col" className="r">
              {kind === "under" ? "Lowest quote touched" : "Highest quote"}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => {
            const q = kind === "under" ? m.surprise : m.feared;
            return (
              <tr key={`${m.release}-${m.symbol}`}>
                <td>
                  <span className={b.kindTag} style={{ "--c": KIND_COLOR[m.kind] } as React.CSSProperties}>
                    {KIND_SHORT[m.kind]}
                  </span>{" "}
                  <span className="num">{day(m.at)}</span>
                </td>
                <td>
                  <a href={m.data} target="_blank" rel="noreferrer" className="link" title="The 1-minute candles this window was scored on (Binance public API)">
                    {m.symbol} ↗
                  </a>
                </td>
                <td className="r num">
                  <span className="down">−{pct(m.down, 1)}</span> <span className="up">+{pct(m.up, 1)}</span>
                </td>
                <td className="r num">
                  {m.touched} / {m.expected.toFixed(2)}
                </td>
                <td className="r num">{q ? `${q.leverage}x ${q.side} at ${fmtProb(q.p)}` : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
    </div>
  );
}

function Misses() {
  return (
    <div className={b.misses}>
      <MissTable rows={PROOF.misses.under} kind="under" caption="Touched far more than quoted" />
      <MissTable rows={PROOF.misses.over} kind="over" caption="Quoted risk that never came: nothing touched" />
      <p className="tiny faint">
        Binance spot, every release type. The first list is ranked by touches beyond the quotes; the second holds windows where nothing was touched, ranked by the touches the
        quotes expected.
      </p>
    </div>
  );
}
