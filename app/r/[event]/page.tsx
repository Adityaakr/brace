import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Countdown } from "../../_components/Countdown";
import { ModeledBadge, OddsFigure } from "../../_components/Odds";
import { ShareButton } from "../../_components/ShareButton";
import { phaseOf } from "../../_components/Slate";
import { getEvent, getReceipt } from "../../_lib/data";
import { fmtDayEt, fmtEt, fmtLev, fmtMove, fmtPct, fmtProb } from "../../_lib/format";
import type { Receipt } from "../../_lib/model";
import { requestNow } from "../../_lib/time";
import s from "./receipt.module.css";

export async function generateMetadata({ params }: PageProps<"/r/[event]">): Promise<Metadata> {
  const { event: slug } = await params;
  const e = await getEvent(slug);
  if (!e) return { title: "Receipt" };
  return {
    title: `Receipt: ${e.title}, ${fmtDayEt(e.at)}`,
    description: `The liq odds Brace quoted before the ${e.title}, how far price moved, and which liquidation levels were touched.`,
  };
}

export default function ReceiptPage({ params }: PageProps<"/r/[event]">) {
  return (
    <div className="page">
      <Suspense fallback={<div className={s.wrap} aria-busy="true" />}>
        <ReceiptBody params={params} />
      </Suspense>
    </div>
  );
}

async function ReceiptBody({ params }: Pick<PageProps<"/r/[event]">, "params">) {
  const { event: slug } = await params;
  const now = await requestNow();
  const res = await getReceipt(slug);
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
            <span className="eyebrow">Brace receipt{res.sample ? " · sample layout" : ""}</span>
            <h1 className={s.title}>{e.title}</h1>
            <span className="small muted num">
              {fmtDayEt(e.at)} · {fmtEt(e.at)} · window {fmtEt(e.windowStart)}–{fmtEt(e.windowEnd)}
            </span>
          </div>
          <span className={s.stamp} data-state={settled ? "settled" : "pending"}>
            {settled ? "Settled" : phase === "live" ? "Live" : "Pending"}
          </span>
        </header>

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
            {res.sample ? (
              <p className="tiny faint">
                Below is a sample with illustrative numbers so you can see how a receipt reads. It is not a record of real positions.
              </p>
            ) : null}
          </div>
        ) : null}

        <Summary r={r} />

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
                  Touched
                </th>
              </tr>
            </thead>
            <tbody>
              {r.lines.map((l, i) => (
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
                    <span className="num tiny faint">{l.wallet}</span>
                    </div>
                  </th>
                  <td className="r">
                    <OddsFigure p={l.quoted} size="sm" />
                  </td>
                  <td className="r num faint">{fmtProb(l.quiet)}</td>
                  <td className="r num">{fmtMove(l.side === "long" ? -l.liqDistance : l.liqDistance)}</td>
                  <td className={`r num ${l.realizedMove < 0 ? "down" : "up"}`}>{fmtMove(l.realizedMove)}</td>
                  <td className="r">
                    {l.touched ? (
                      <span className="chip" data-band="critical">
                        Touched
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

        <footer className={s.foot}>
          <ModeledBadge title="Quoted odds are modeled; the realized column is market data." />
          <span className="tiny faint">Touch is checked against the most adverse price inside the window.</span>
        </footer>
      </article>

      <div className="row wrap" style={{ "--gap": "10px" } as React.CSSProperties}>
        <ShareButton title={`Brace receipt: ${e.title}`} text="Quoted liq odds vs what happened" label="Share receipt" />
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
  const expected = r.summary.meanQuoted * r.summary.positions;
  const touched = Math.round(r.summary.touchedShare * r.summary.positions);
  return (
    <dl className={s.summary}>
      <div>
        <dt>Positions</dt>
        <dd className="num">{r.summary.positions}</dd>
      </div>
      <div>
        <dt>Expected touches</dt>
        <dd className="num">{expected.toFixed(1)}</dd>
      </div>
      <div>
        <dt>Touched</dt>
        <dd className="num">{touched}</dd>
      </div>
      <div>
        <dt title="Mean squared error of the quoted odds; lower is better, 0.25 is a coin flip">Brier</dt>
        <dd className="num">{r.summary.brier === null ? "—" : r.summary.brier.toFixed(3)}</dd>
      </div>
      {r.realized.map((x) => (
        <div key={x.market}>
          <dt>{x.market} range</dt>
          <dd className="num">
            {fmtPct((x.low - x.open) / x.open, 2)} / +{fmtPct((x.high - x.open) / x.open, 2)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
