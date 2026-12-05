import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Countdown } from "../../_components/Countdown";
import { ModeledBadge, OddsFigure } from "../../_components/Odds";
import { ShareButton } from "../../_components/ShareButton";
import { phaseOf } from "../../_components/Slate";
import { Committed } from "../../_components/receipts/Committed";
import { getCommitment, getEvent, getReceipt } from "../../_lib/data";
import { fmtBrier, fmtDayEt, fmtEt, fmtLev, fmtMove, fmtPrice, fmtProb, fmtUsdCompact } from "../../_lib/format";
import type { RealizedPathView, Receipt, ReceiptLine } from "../../_lib/model";
import { requestNow } from "../../_lib/time";
import s from "./receipt.module.css";

export async function generateMetadata({ params }: PageProps<"/r/[event]">): Promise<Metadata> {
  const { event: slug } = await params;
  const e = await getEvent(slug);
  if (!e) return { title: "Receipt" };
  return {
    title: `Receipt: ${e.title}, ${fmtDayEt(e.at)}`,
    description: `The liq odds Brace Markets quoted before the ${e.title}, how far price moved, and which liquidation levels were touched.`,
  };
}

export default function ReceiptPage({ params }: PageProps<"/r/[event]">) {
  return (
    <div className="screen">
      <Suspense fallback={<div className={s.wrap} aria-busy="true" />}>
        <ReceiptBody params={params} />
      </Suspense>
    </div>
  );
}

async function ReceiptBody({ params }: Pick<PageProps<"/r/[event]">, "params">) {
  const { event: slug } = await params;
  const now = await requestNow();
  const [res, commitment] = await Promise.all([getReceipt(slug), getCommitment(slug)]);
  if (!res) notFound();
  if (!res.ok) {
    return (
      <div className={s.wrap}>
        <h1 className="h2">Couldn&apos;t load this receipt</h1>
        <p className="muted">{res.error.message}</p>
      </div>
    );
  }
  const r = res.data;
  const e = r.event;
  const phase = phaseOf(e, now);
  const settled = r.state === "settled";

  return (
    <div className={s.wrap}>
      <article className={`card ${s.receipt} rise`}>
        <header className={s.top}>
          <div className="stack" style={{ "--gap": "4px" } as React.CSSProperties}>
            <span className="eyebrow">Brace receipt</span>
            <h1 className={s.title}>{e.title}</h1>
            <span className="small muted num">
              {fmtDayEt(e.at)} · {fmtEt(e.at)} · window {fmtEt(e.windowStart)}–{fmtEt(e.windowEnd)}
            </span>
          </div>
          <span className={s.stamp} data-state={settled ? "settled" : "pending"}>
            {settled ? "Settled" : phase === "live" ? "Live" : "Pending"}
          </span>
        </header>

        {r.snapshotAt ? (
          <p className="tiny faint num">
            Quotes frozen {fmtDayEt(r.snapshotAt)} {fmtEt(r.snapshotAt)}
            {r.settledAt ? ` · settled ${fmtEt(r.settledAt)}` : ""}
            {r.summary.traders ? ` · ${r.summary.traders} wallets` : ""}
          </p>
        ) : null}

        {commitment ? <Committed commitment={commitment} snapshotAt={r.snapshotAt ?? null} /> : null}

        {!settled ? (
          <div className={s.pending}>
            {phase === "upcoming" ? (
              <p>
                Quotes are snapshotted before the window opens. This receipt settles after {fmtEt(e.windowEnd)}, in{" "}
                <Countdown to={e.windowEnd} serverNow={now} className="num" />.
              </p>
            ) : phase === "live" ? (
              <p>The window is open. Quotes are locked; the realized path settles at {fmtEt(e.windowEnd)}.</p>
            ) : (
              <p>The window has closed. Settlement against the realized price path is running.</p>
            )}
            {!r.lines.length ? (
              <p className="tiny faint">
                No snapshot yet: Brace freezes every open Phoenix position&apos;s quoted odds before the window, then scores them against the realized path here.
              </p>
            ) : null}
          </div>
        ) : null}

        {r.lines.length ? <Summary r={r} /> : null}

        {r.realized.length ? (
          <div className={s.paths}>
            {r.realized.map((path) => (
              <PathChart key={path.market} path={path} levels={r.lines.filter((l) => l.market === path.market)} windowMinutes={90} />
            ))}
          </div>
        ) : null}

        {r.lines.length ? <LinesTable lines={r.lines.slice(0, SHOWN)} /> : null}
        {r.lines.length > SHOWN ? (
          <details className="drawer">
            <summary>
              {r.lines.length - SHOWN} more positions
            </summary>
            <LinesTable lines={r.lines.slice(SHOWN, MAX_ROWS)} />
            {r.lines.length > MAX_ROWS ? <p className="tiny faint">Showing the first {MAX_ROWS}; the full record is in the calibration data.</p> : null}
          </details>
        ) : null}

        <footer className={s.foot}>
          <ModeledBadge title="Quoted odds are modeled; the realized column is market data." />
          <span className="tiny faint">Touch is checked against the most adverse price inside the window.</span>
        </footer>
      </article>

      <div className="row wrap" style={{ "--gap": "10px" } as React.CSSProperties}>
        <ShareButton title={`Brace Markets receipt: ${e.title}`} text="Quoted liq odds vs what happened" label="Share receipt" />
        <Link href={`/e/${e.slug}`} className="btn btn-sm btn-ghost">
          Event page
        </Link>
        <Link href="/calibration" className="btn btn-sm btn-ghost">
          Calibration record
        </Link>
      </div>
    </div>
  );
}

function Summary({ r }: { r: Receipt }) {
  const { summary } = r;
  return (
    <dl className={s.summary}>
      <div>
        <dt>Positions</dt>
        <dd className="num">{summary.positions}</dd>
      </div>
      <div>
        <dt title="Sum of quoted liq odds: how many touches the model expected">Expected touches</dt>
        <dd className="num">
          {summary.expectedTouches.toFixed(1)}
          {summary.expectedTouchesQuiet !== undefined ? <span className={s.sub}> vs {summary.expectedTouchesQuiet.toFixed(2)} quiet</span> : null}
        </dd>
      </div>
      <div>
        <dt>Touched</dt>
        <dd className="num">{summary.touched === null ? "—" : summary.touched}</dd>
      </div>
      <div>
        <dt title="Mean squared error of the quoted odds; lower is better, 0.25 is a coin flip">Brier</dt>
        <dd className="num">{fmtBrier(summary.brier)}</dd>
      </div>
    </dl>
  );
}

const SHOWN = 25;
const MAX_ROWS = 300;

function LinesTable({ lines }: { lines: ReceiptLine[] }) {
  return (
    <div className="table-scroll">
      <table className={`table ${s.table}`}>
        <caption className="sr-only">Quoted liq odds against what happened, per position</caption>
        <thead>
          <tr>
            <th scope="col">Position</th>
            <th scope="col" className="r">
              Quoted
            </th>
            <th scope="col" className="r">
              Quiet
            </th>
            <th scope="col" className="r">
              Liq at
            </th>
            <th scope="col" className="r">
              Worst move
            </th>
            <th scope="col" className="r">
              Result
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i} data-touched={l.touched ? "" : undefined}>
              <th scope="row">
                <div className={s.pos}>
                  <span className="row" style={{ "--gap": "7px" } as React.CSSProperties}>
                    <strong>{l.market}</strong>
                    <span className="side" data-side={l.side}>
                      {l.side}
                    </span>
                    <span className="num faint">{fmtLev(l.leverage)}</span>
                  </span>
                  <span className="num tiny faint">
                    {l.address ? (
                      <Link href={`/w/${l.address}`} prefetch={false} className={s.walletLink} title="This wallet on Phoenix, read-only">
                        {l.wallet}
                      </Link>
                    ) : (
                      l.wallet
                    )}
                    {l.notional ? ` · ${fmtUsdCompact(l.notional)}` : ""}
                  </span>
                </div>
              </th>
              <td className="r">
                <OddsFigure p={l.quoted} size="sm" />
              </td>
              <td className="r num faint">{fmtProb(l.quiet)}</td>
              <td className="r num">{fmtMove(l.side === "long" ? -l.liqDistance : l.liqDistance)}</td>
              <td className={`r num ${l.realizedMove === null ? "faint" : l.realizedMove < 0 ? "down" : "up"}`}>
                {l.realizedMove === null ? "—" : fmtMove(l.realizedMove)}
              </td>
              <td className="r">
                {l.touched === null ? (
                  <span className="chip">Pending</span>
                ) : l.touched ? (
                  <span className="chip" data-band="critical">
                    Touched{l.firstTouchMinute != null ? ` +${l.firstTouchMinute}m` : ""}
                  </span>
                ) : (
                  <span className="chip" data-band="calm">
                    Held
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The realized 1-minute mark path for one asset, with the liquidation levels
 * of the positions quoted on it. Server-rendered SVG, one <path> for the
 * high/low band, so even a 90-bar window is a few hundred bytes.
 */
function PathChart({ path, levels, windowMinutes }: { path: RealizedPathView; levels: ReceiptLine[]; windowMinutes: number }) {
  const W = 320;
  const H = 120;
  const pad = 6;
  const lvl = levels.map((l) => ({ price: path.open * (1 + (l.side === "long" ? -l.liqDistance : l.liqDistance)), touched: l.touched }));
  const near = lvl.filter((x) => Math.abs(x.price / path.open - 1) < 0.08);
  const lo = Math.min(path.low, ...near.map((x) => x.price)) * 0.999;
  const hi = Math.max(path.high, ...near.map((x) => x.price)) * 1.001;
  const x = (m: number) => pad + (m / windowMinutes) * (W - 2 * pad);
  const y = (p: number) => pad + (1 - (p - lo) / (hi - lo || 1)) * (H - 2 * pad);
  const top = path.bars.map(([m, , h]) => `${x(m).toFixed(1)},${y(h).toFixed(1)}`);
  const bottom = [...path.bars].reverse().map(([m, l]) => `${x(m).toFixed(1)},${y(l).toFixed(1)}`);
  const release = 30;
  return (
    <figure className={s.chart}>
      <figcaption className={s.chartHead}>
        <strong>{path.market}</strong>
        <span className="num tiny muted">
          {fmtPrice(path.open)} → {fmtPrice(path.close)} · low {fmtMove(path.low / path.open - 1)} · high {fmtMove(path.high / path.open - 1)}
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className={s.svg} role="img" aria-label={`${path.market} mark price through the window`}>
        <line x1={x(release)} x2={x(release)} y1={0} y2={H} className={s.release} />
        <line x1={0} x2={W} y1={y(path.open)} y2={y(path.open)} className={s.openLine} />
        {near.map((l, i) => (
          <line key={i} x1={0} x2={W} y1={y(l.price)} y2={y(l.price)} className={l.touched ? s.lvlHit : s.lvl} />
        ))}
        {path.bars.length > 1 ? <polygon points={[...top, ...bottom].join(" ")} className={s.band} /> : null}
      </svg>
      {path.coverage < 0.9 ? <p className="tiny faint">Price data covers {Math.round(path.coverage * 100)}% of the window.</p> : null}
    </figure>
  );
}
