import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";
import { sessionOk, STATS_COOKIE } from "@/lib/stats/auth";
import { parseRange, statsReport, type StatsRange, type StatsReport } from "@/lib/stats/query";
import s from "./page.module.css";

export const metadata: Metadata = {
  title: "Internal stats",
  robots: { index: false, follow: false },
};

/**
 * /stats/internal: Brace's private dashboard (lib/stats). Behind a password
 * (lib/stats/auth.ts); everything is aggregated on the server and the page
 * ships no chart library and no client JavaScript of its own.
 */
export default function StatsPage({ searchParams }: PageProps<"/stats/internal">) {
  return (
    <div className="screen">
      <Suspense fallback={<div className="box" style={{ minHeight: 480 }} aria-busy="true" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

async function Body({ searchParams }: { searchParams: PageProps<"/stats/internal">["searchParams"] }) {
  await connection();
  const [jar, sp] = await Promise.all([cookies(), searchParams]);
  if (!sessionOk(jar.get(STATS_COOKIE)?.value)) return <Login error={one(sp.error)} />;
  const range = parseRange({ from: one(sp.from), to: one(sp.to), days: one(sp.days) });
  let report: StatsReport;
  try {
    report = await statsReport(range);
  } catch (err) {
    return (
      <section className="box">
        <div className="box-body">
          <h1>Stats are unavailable</h1>
          <p className="muted">The stats database did not answer: {err instanceof Error ? err.message : String(err)}</p>
        </div>
      </section>
    );
  }
  return <Dashboard r={report} range={range} />;
}

function Login({ error }: { error: string | null }) {
  const msg = error === "1" ? "That password is not right." : error === "slow" ? "Too many tries. Wait a minute." : error === "config" ? "No stats password is configured on this deployment." : null;
  return (
    <section className={`box ${s.login}`} aria-labelledby="login-h">
      <div className="box-body">
        <h1 id="login-h">Brace internal stats</h1>
        <p className="muted">Private. Sign in with the stats password (or the admin token).</p>
        <form method="post" action="/api/admin/session" className={s.loginForm}>
          <label>
            <span>Password</span>
            <input type="password" name="password" autoComplete="current-password" required minLength={16} />
          </label>
          <button type="submit" className="btn btn-primary">
            Sign in
          </button>
          {msg ? (
            <p role="alert" className={s.err}>
              {msg}
            </p>
          ) : null}
        </form>
      </div>
    </section>
  );
}

const usd = (n: number) =>
  n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `$${(n / 1e3).toFixed(1)}k` : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const int = (n: number) => n.toLocaleString("en-US");
const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(a / b < 0.1 ? 1 : 0)}%` : "–");
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

function Dashboard({ r, range }: { r: StatsReport; range: StatsRange }) {
  const t = r.trading.totals;
  const presets: [string, string][] = [
    ["7d", "?days=7"],
    ["30d", "?days=30"],
    ["90d", "?days=90"],
    ["All", "?from=all"],
  ];
  return (
    <>
      <header className={`screen-head ${s.head}`}>
        <div>
          <h1>Brace internal stats</h1>
          <p>
            {range.from} to {range.to} UTC · {r.range.days} day{r.range.days === 1 ? "" : "s"} · as of {r.asOf.slice(11, 16)} UTC
            {r.database ? "" : " · no stats database on this deployment"}
          </p>
        </div>
        <div className={s.controls}>
          <nav className="seg" aria-label="Range">
            {presets.map(([label, href]) => (
              <a key={label} href={`/stats/internal${href}`}>
                {label}
              </a>
            ))}
          </nav>
          <form method="get" className={s.range}>
            <input type="date" name="from" defaultValue={range.from} aria-label="From" />
            <input type="date" name="to" defaultValue={range.to} aria-label="To" />
            <button type="submit" className="btn">
              Apply
            </button>
          </form>
          <form method="post" action="/api/admin/session">
            <input type="hidden" name="logout" value="1" />
            <button type="submit" className="btn">
              Sign out
            </button>
          </form>
        </div>
      </header>

      <dl className={s.kpis}>
        <Kpi label="Volume (filled)" value={usd(t.filledUsd)} note={t.fillsPending ? `${t.fillsPending} fills pending` : undefined} />
        <Kpi label="Submitted notional" value={usd(t.submittedUsd)} />
        <Kpi label="Trades" value={int(t.trades)} note={`${int(t.txs)} txs in all`} />
        <Kpi label="Traders" value={int(t.uniqueTraders)} />
        <Kpi label="Visitors" value={int(r.traffic.visitors)} note={`${int(r.traffic.pageviews)} page views`} />
        <Kpi label="Visitor → trader" value={pct(t.uniqueTraders, r.traffic.visitors)} />
        <Kpi label="Builder fees" value={usd(t.builderFeesUsd)} note={t.builderFeesUsd ? undefined : "attribution off"} />
        <Kpi label="Deposits / withdrawals" value={`${usd(r.trading.flows.depositsUsd)} / ${usd(r.trading.flows.withdrawalsUsd)}`} />
      </dl>

      <div className={s.grid}>
        <Box title="Volume by day" wide>
          <Bars rows={r.trading.byDay.map((d) => ({ label: d.day, value: d.filledUsd, alt: d.submittedUsd }))} format={usd} legend={["Filled", "Submitted"]} />
        </Box>
        <Box title="Visitors by day" wide>
          <Bars rows={r.traffic.byDay.map((d) => ({ label: d.day, value: d.visitors, alt: d.pageviews }))} format={int} legend={["Visitors", "Page views"]} />
        </Box>
        <Box title="Funnel" wide>
          <Funnel steps={r.funnel} />
        </Box>
        <Box title="By market">
          <Table
            head={["Market", "Venue", "Filled", "Submitted", "Trades"]}
            rows={r.trading.byMarket.map((m) => [m.market, m.venue, usd(m.filledUsd), usd(m.submittedUsd), int(m.trades)])}
            empty="No trades in this range."
          />
        </Box>
        <Box title="By venue">
          <Table
            head={["Venue", "Filled", "Submitted", "Trades", "Traders"]}
            rows={r.trading.byVenue.map((v) => [v.venue, usd(v.filledUsd), usd(v.submittedUsd), int(v.trades), int(v.traders)])}
            empty="No trades in this range."
          />
        </Box>
        <Box title="By kind (every confirmed tx)">
          <Table
            head={["Kind", "Type", "Count", "Notional"]}
            rows={r.trading.byKind.map((k) => [k.kind, k.orderType ?? "–", int(k.count), usd(k.notionalUsd)])}
            empty="Nothing confirmed in this range."
          />
        </Box>
        <Box title="Plays">
          <Table head={["Play", "Txs", "Notional"]} rows={r.trading.byPlay.map((p) => [p.play, int(p.count), usd(p.notionalUsd)])} empty="No Timeout, Shield, Hedge or Floor legs yet." />
        </Box>
        <Box title="Retention">
          <dl className={s.mini}>
            <Kpi label="DAU" value={int(r.retention.dau)} />
            <Kpi label="WAU" value={int(r.retention.wau)} />
            <Kpi label="MAU" value={int(r.retention.mau)} />
            <Kpi label="Wallets seen" value={int(r.retention.walletsSeen)} />
            <Kpi label="New wallets" value={int(r.retention.newWallets)} />
            <Kpi label="Returning wallets" value={int(r.retention.returningWallets)} />
            <Kpi label="Traded 2+ times" value={int(r.retention.repeatTraders)} />
          </dl>
        </Box>
        <Box title="Product usage">
          <dl className={s.mini}>
            <Kpi label="Brace AI questions" value={int(r.product.aiQuestions)} />
            <Kpi label="Alerts created" value={int(r.product.alertsCreated)} />
            <Kpi label="Alerts fired" value={int(r.product.alertsFired)} />
            <Kpi label="Receipt views" value={int(r.product.receiptViews)} />
            <Kpi label="Calibration views" value={int(r.product.calibrationViews)} />
            <Kpi label="Embed views" value={int(r.product.embedViews)} />
            <Kpi label="Blink calls" value={int(r.product.blinkCalls)} />
            <Kpi label="Public API calls" value={int(r.product.publicApiCalls)} />
          </dl>
        </Box>
        <Box title="Recent transactions" wide>
          <Table
            head={["Time (UTC)", "Venue", "Kind", "Market", "Side", "Notional", "Filled", "Status", "Wallet", "Tx"]}
            rows={r.trading.recent.map((x) => [
              x.at.slice(5, 16).replace("T", " "),
              x.venue,
              x.kind + (x.builder ? " ·F" : ""),
              x.market ?? "–",
              x.side ?? "–",
              usd(x.notionalUsd),
              x.filledUsd === null ? "…" : usd(x.filledUsd),
              x.status + (x.source === "reported" ? " (wallet)" : ""),
              short(x.wallet),
              <a key={x.signature} href={`https://solscan.io/tx/${x.signature}`} target="_blank" rel="noreferrer">
                {short(x.signature)}
              </a>,
            ])}
            empty="No transactions in this range."
          />
        </Box>
        <Box title="Top pages">
          <Table head={["Page", "Views", "Visitors"]} rows={r.traffic.topPages.map((p) => [p.path, int(p.views), int(p.visitors)])} empty="No page views yet." />
        </Box>
        <Box title="Referrers and campaigns">
          <Table
            head={["Source", "Visitors"]}
            rows={[
              ...r.traffic.referrers.map((x) => [x.ref, int(x.visitors)]),
              ...r.traffic.campaigns.map((c) => [`utm: ${[c.source, c.medium, c.campaign].filter(Boolean).join(" / ")}`, int(c.visitors)]),
            ]}
            empty="No outside referrers yet."
          />
        </Box>
        <Box title="Devices and countries">
          <Table
            head={["", "Visitors"]}
            rows={[...r.traffic.devices.map((d) => [d.device, int(d.visitors)]), ...r.traffic.countries.map((c) => [c.country, int(c.visitors)])]}
            empty="No visitors yet."
          />
        </Box>
        <Box title="API by route">
          <Table head={["Route", "Calls", "Avg ms", "Errors"]} rows={r.product.apiByRoute.map((a) => [a.route, int(a.calls), int(a.avgMs), int(a.errors)])} empty="No API calls counted yet." />
        </Box>
        <Box title="Errors">
          <Table
            head={["Where", "Count"]}
            rows={[...r.product.apiErrors.map((e) => [`${e.route} ${e.status}`, int(e.count)]), ...r.product.clientErrors.map((e) => [`browser: ${e.code}`, int(e.count)])]}
            empty="No errors counted."
          />
        </Box>
      </div>
      <p className={`faint small ${s.foot}`}>
        Volume is filled notional: Phoenix fills read back from Phoenix, plus World buys confirmed on chain. Only transactions Brace built and saw confirmed count. Visitors are
        counted from a random browser id, hashed; no IPs or cookies. JSON: <code>/api/admin/stats</code>, <code>/api/admin/volume</code>; CLI: <code>pnpm stats</code>.
      </p>
    </>
  );
}

function Kpi({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className={s.kpi}>
      <dt>{label}</dt>
      <dd className="num">{value}</dd>
      {note ? <dd className={s.note}>{note}</dd> : null}
    </div>
  );
}

function Box({ title, wide, children }: { title: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <section className={`box ${wide ? s.wide : ""}`} aria-label={title}>
      <div className="box-head">
        <h2>{title}</h2>
      </div>
      <div className={`box-body ${s.body}`}>{children}</div>
    </section>
  );
}

function Table({ head, rows, empty }: { head: string[]; rows: React.ReactNode[][]; empty: string }) {
  if (!rows.length) return <p className="muted small">{empty}</p>;
  return (
    <div className={s.scroll}>
      <table className={s.table}>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Daily bars: the main series solid, the second as a faint bar behind it. Server SVG. */
function Bars({ rows, format, legend }: { rows: { label: string; value: number; alt: number }[]; format: (n: number) => string; legend: [string, string] }) {
  if (!rows.length) return <p className="muted small">Nothing in this range yet.</p>;
  const W = 720;
  const H = 160;
  const max = Math.max(1, ...rows.map((r) => Math.max(r.value, r.alt)));
  const bw = W / rows.length;
  const gap = Math.min(4, bw * 0.2);
  return (
    <figure className={s.chart}>
      <svg viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label={`${legend[0]} by day, peak ${format(max)}`} preserveAspectRatio="none">
        {rows.map((r, i) => {
          const x = i * bw + gap / 2;
          const ha = (r.alt / max) * H;
          const hv = (r.value / max) * H;
          return (
            <g key={r.label}>
              <title>{`${r.label}: ${legend[0]} ${format(r.value)}, ${legend[1]} ${format(r.alt)}`}</title>
              <rect x={x} y={H - ha} width={bw - gap} height={ha} className={s.alt} />
              <rect x={x} y={H - hv} width={bw - gap} height={hv} className={s.main} />
            </g>
          );
        })}
        <text x={0} y={H + 14} className={s.axis}>
          {rows[0]!.label}
        </text>
        <text x={W} y={H + 14} className={s.axis} textAnchor="end">
          {rows[rows.length - 1]!.label}
        </text>
      </svg>
      <figcaption className="faint small">
        <span className={s.keyMain} /> {legend[0]} <span className={s.keyAlt} /> {legend[1]} · peak {format(max)}
      </figcaption>
    </figure>
  );
}

function Funnel({ steps }: { steps: { step: string; visitors: number }[] }) {
  if (!steps.length || !steps[0]!.visitors) return <p className="muted small">No visitors counted in this range yet.</p>;
  const top = steps[0]!.visitors;
  return (
    <ol className={s.funnel}>
      {steps.map((st, i) => (
        <li key={st.step}>
          <span className={s.fLabel}>{st.step}</span>
          <span className={s.fBar} aria-hidden>
            <i style={{ width: `${Math.max(0.5, (st.visitors / top) * 100)}%` }} />
          </span>
          <span className="num">{int(st.visitors)}</span>
          <span className={`num faint ${s.fPct}`}>{i === 0 ? "" : pct(st.visitors, steps[i - 1]!.visitors)}</span>
        </li>
      ))}
    </ol>
  );
}
