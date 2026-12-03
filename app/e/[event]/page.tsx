import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { AddressForm } from "../../_components/address-form";
import { Countdown } from "../../_components/Countdown";
import { EventTimeline } from "../../_components/EventTimeline";
import { ModeledBadge } from "../../_components/Odds";
import { phaseOf } from "../../_components/Slate";
import { getBoard, getEvent, getUpcoming } from "../../_lib/data";
import { BAND_LABEL, fmtDayEt, fmtEt, fmtIst, fmtMove, fmtPct, fmtProb, fmtUsdCompact } from "../../_lib/format";
import { moveFor } from "../../_lib/mock";
import type { BoardStats, SlateEvent } from "../../_lib/model";
import { requestNow } from "../../_lib/time";
import s from "./event.module.css";

export async function generateMetadata({ params }: PageProps<"/e/[event]">): Promise<Metadata> {
  const { event: slug } = await params;
  const e = await getEvent(slug);
  if (!e) return { title: "Event" };
  return {
    title: `${e.title}, ${fmtDayEt(e.at)}`,
    description: `How much Phoenix open interest carries high liq odds into the ${e.title} at ${fmtEt(e.at)}.`,
  };
}

export default function EventPage({ params }: PageProps<"/e/[event]">) {
  return (
    <div className="page">
      <Suspense fallback={<div className={s.wrap} aria-busy="true" />}>
        <EventBody params={params} />
      </Suspense>
    </div>
  );
}

async function EventBody({ params }: Pick<PageProps<"/e/[event]">, "params">) {
  const { event: slug } = await params;
  const now = await requestNow();
  if (slug === "next") {
    const [next] = await getUpcoming(now);
    if (!next) notFound();
    redirect(`/e/${next.slug}`);
  }
  const e = await getEvent(slug);
  if (!e) notFound();
  const board = await getBoard(slug);
  const phase = phaseOf(e, now);

  return (
    <div className={s.wrap}>
      <header className={`${s.head} rise`}>
        <span className="eyebrow">
          {fmtDayEt(e.at)} · {e.detail}
        </span>
        <h1 className={s.title}>{e.title}</h1>
        <div className={s.times}>
          <span className="num">{fmtEt(e.at)}</span>
          <span className="num faint">{fmtIst(e.at)}</span>
          {e.also ? (
            <span className="faint">
              {e.also.label} {fmtEt(e.also.at)}
            </span>
          ) : null}
        </div>
        <div className={s.cdRow}>
          {phase === "upcoming" ? (
            <>
              <span className="tiny faint">Release in</span>
              <Countdown to={e.at} serverNow={now} className={`num ${s.cd}`} />
            </>
          ) : phase === "live" ? (
            <span className={s.live}>
              <span className="live-dot" /> Inside the window now
            </span>
          ) : (
            <Link href={`/r/${e.slug}`} className="btn btn-primary">
              Read the receipt
            </Link>
          )}
        </div>
        <EventTimeline e={e} now={now} />
      </header>

      <section className="card card-pad" aria-labelledby="board-h">
        <div className="section-head">
          <div className="stack" style={{ "--gap": "4px" } as React.CSSProperties}>
            <span className="eyebrow">Public board{board?.sample ? " · sample" : ""}</span>
            <h2 id="board-h" className="h2">
              What&apos;s riding into the print
            </h2>
          </div>
          <ModeledBadge />
        </div>
        {board ? <Board b={board.data} e={e} /> : <p className="muted">No tracked wallets yet.</p>}
      </section>

      <section className="card card-pad" aria-labelledby="out-h">
        <div className="section-head">
          <h2 id="out-h" className="h2">
            Outcomes and moves
          </h2>
        </div>
        <Outcomes e={e} />
      </section>

      <section className={`card card-pad ${s.check}`} aria-labelledby="chk-h">
        <h2 id="chk-h" className="h2">
          What does it do to your book?
        </h2>
        <p className="muted small">Paste a wallet to see liq odds for each of its positions through this window.</p>
        <AddressForm />
      </section>

      <div className="row wrap" style={{ "--gap": "10px" } as React.CSSProperties}>
        <Link href={`/r/${e.slug}`} className="btn">
          Receipt
        </Link>
        <Link href="/calibration" className="btn btn-ghost">
          Track record
        </Link>
        {e.sourceUrl ? (
          <a href={e.sourceUrl} className="btn btn-ghost" target="_blank" rel="noreferrer">
            Official schedule ↗
          </a>
        ) : null}
      </div>
    </div>
  );
}

function Board({ b, e }: { b: BoardStats; e: SlateEvent }) {
  const share = b.notional > 0 ? b.notionalAbove25 / b.notional : 0;
  return (
    <div className="stack" style={{ "--gap": "18px" } as React.CSSProperties}>
      <div className={s.bigStat}>
        <span className={`num ${s.bigNum}`} data-band-text="critical">
          {fmtUsdCompact(b.notionalAbove25)}
        </span>
        <p className="muted">
          of tracked open interest carries <strong>liq odds above 25%</strong> into the {e.short === "Fed" ? "Fed decision" : e.title.replace(/^US /, "")}
          : {fmtPct(share, 0)} of {fmtUsdCompact(b.notional)} across {b.positions} positions in {b.wallets} wallets.
        </p>
      </div>
      <div className={s.stack} role="img" aria-label="Open interest by liq-odds band">
        {b.bands.map((x) =>
          x.notional > 0 ? <span key={x.band} data-band={x.band} style={{ flexGrow: x.notional }} title={`${BAND_LABEL[x.band]}: ${fmtUsdCompact(x.notional)}`} /> : null,
        )}
      </div>
      <dl className={s.bands}>
        {b.bands.map((x) => (
          <div key={x.band}>
            <dt>
              <span className="chip chip-dot" data-band={x.band}>
                {BAND_LABEL[x.band]}
              </span>
              <span className="tiny faint">{bandRange(x.band)}</span>
            </dt>
            <dd className="num">{fmtUsdCompact(x.notional)}</dd>
            <dd className="tiny faint">{x.positions} positions</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function bandRange(b: string) {
  return b === "calm" ? "< 1%" : b === "watch" ? "1–5%" : b === "danger" ? "5–25%" : "≥ 25%";
}

function Outcomes({ e }: { e: SlateEvent }) {
  const assets = Object.keys(e.jumpSd);
  return (
    <div className="table-scroll">
      <table className="table" style={{ minWidth: 460 }}>
        <thead>
          <tr>
            <th scope="col">Outcome</th>
            <th scope="col" className="r">
              Odds
            </th>
            {assets.map((a) => (
              <th key={a} scope="col" className="r">
                {a}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {e.outcomes.map((o) => (
            <tr key={o.label}>
              <th scope="row">
                {o.label}{" "}
                <span className="badge-modeled" style={{ marginLeft: 6 }}>
                  {o.source === "kalshi" ? "Kalshi" : "Model"}
                </span>
              </th>
              <td className="r num">{fmtProb(o.prob)}</td>
              {assets.map((a) => {
                const m = moveFor(e, a, o.move);
                return (
                  <td key={a} className={`r num ${m < 0 ? "down" : m > 0 ? "up" : ""}`}>
                    {fmtMove(m)}
                  </td>
                );
              })}
            </tr>
          ))}
          <tr>
            <th scope="row" className="faint">
              Release jump, 1σ
            </th>
            <td className="r faint">—</td>
            {assets.map((a) => (
              <td key={a} className="r num faint">
                ±{fmtPct(e.jumpSd[a] ?? 0, 1)}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <p className="tiny faint" style={{ padding: "10px 10px 0" }}>
        Kalshi odds are read-only quotes from its public board, shown as an input, not something you can buy here. Moves per outcome are modeled
        and scale with each asset&apos;s jump size.
      </p>
    </div>
  );
}
