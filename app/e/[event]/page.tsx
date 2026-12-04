import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { AddressForm } from "../../_components/address-form";
import { Countdown } from "../../_components/Countdown";
import { EventTimeline } from "../../_components/EventTimeline";
import { LiveOdds, LiveOddsSkeleton } from "../../_components/markets/LiveOdds";
import { ModeledBadge, OddsPair } from "../../_components/Odds";
import { phaseOf } from "../../_components/Slate";
import { getBoard, getEvent, getUpcoming } from "../../_lib/data";
import { getSavedBook } from "../../_lib/book";
import { RiskMatrix } from "../../_components/book/RiskMatrix";
import { BAND_LABEL, plural, shortAddr, fmtDayEt, fmtEt, fmtIst, fmtLev, fmtMove, fmtPct, fmtProb, fmtUsdCompact } from "../../_lib/format";
import { moveFor } from "../../_lib/events";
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

/**
 * The trader's own positions through this release, from the book saved on
 * this device, with the ticket one tap away. Without a saved book, the paste
 * field sits here, near the top, instead of at the foot of the page.
 */
async function YourBook({ e, now }: { e: SlateEvent; now: number }) {
  const saved = await getSavedBook(now);
  const view = saved?.res.ok ? saved.res.data : null;
  const x = view?.exposures.filter((x) => x.event.slug === e.slug) ?? [];
  if (saved && view && view.wallet.positions.length && x.length) {
    return (
      <section className="card card-pad" aria-labelledby="yours-h">
        <div className="section-head">
          <div className="stack" style={{ "--gap": "4px" } as React.CSSProperties}>
            <span className="small faint row" style={{ "--gap": "8px" } as React.CSSProperties}>
              <span className="live-dot" aria-hidden="true" /> Your book · <span className="num">{shortAddr(saved.address)}</span>
            </span>
            <h2 id="yours-h" className="h2">
              What {e.phrase} does to your book
            </h2>
          </div>
          <Link href={`/w/${encodeURIComponent(saved.address)}?e=${e.slug}#positions`} className="small link" prefetch={false}>
            Full book
          </Link>
        </div>
        <RiskMatrix
          address={saved.address}
          positions={view.wallet.positions}
          exposures={x}
          now={now}
          maxEvents={1}
          maxRows={6}
          caption={`Your positions through ${e.phrase}: modeled liq odds`}
        />
      </section>
    );
  }
  return (
    <section className={`card card-pad ${s.check}`} aria-labelledby="chk-h">
      <h2 id="chk-h" className="h2">
        What does it do to your book?
      </h2>
      <p className="muted small">
        {saved && view && !view.wallet.positions.length
          ? `${shortAddr(saved.address)} has no open Phoenix positions. Paste another wallet to see its liq odds through this window.`
          : saved && view
            ? `Brace prices your book through a release from two weeks out; ${e.phrase} is further away than that.`
            : "Paste a wallet to see liq odds for each of its positions through this window."}
      </p>
      <AddressForm />
    </section>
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

      {phase !== "done" ? (
        <Suspense fallback={<div className="card" style={{ minHeight: 180 }} aria-busy="true" />}>
          <YourBook e={e} now={now} />
        </Suspense>
      ) : null}

      <section className="card card-pad" aria-labelledby="mkt-h">
        <div className="section-head">
          <h2 id="mkt-h" className="h2">
            What the market prices
          </h2>
        </div>
        <Suspense fallback={<LiveOddsSkeleton />}>
          <LiveOdds id={e.slug} kind={e.kind} releaseAt={Date.parse(e.at)} />
        </Suspense>
      </section>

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
        {board ? <Board b={board.data} e={e} sample={board.sample} /> : <p className="muted">No tracked wallets yet.</p>}
        {board && !board.sample ? <TopRisk b={board.data} /> : null}
        {board?.data.takenAt ? (
          <p className="tiny faint num">
            Snapshot {fmtDayEt(board.data.takenAt)} {fmtEt(board.data.takenAt)} · every wallet with an open Phoenix position
          </p>
        ) : board?.sample ? (
          <p className="tiny faint">Sample numbers. The live board fills in when Brace snapshots every Phoenix book before the release.</p>
        ) : null}
      </section>

      <section className="card card-pad" aria-labelledby="out-h">
        <div className="section-head">
          <h2 id="out-h" className="h2">
            Outcomes and moves
          </h2>
        </div>
        <Outcomes e={e} />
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

function Board({ b, e, sample }: { b: BoardStats; e: SlateEvent; sample?: boolean }) {
  const share = b.notional > 0 ? b.notionalAbove25 / b.notional : 0;
  return (
    <div className="stack" style={{ "--gap": "18px" } as React.CSSProperties}>
      <div className={s.bigStat} data-sample={sample ? "" : undefined}>
        {b.notionalAbove25 > 0 ? (
          <>
            <span className={`num ${s.bigNum}`} data-band-text="critical">
              {fmtUsdCompact(b.notionalAbove25)}
            </span>
            <p className="muted">
              of tracked open interest carries <strong>liq odds above 25%</strong> into {e.phrase}: {fmtPct(share, 0)} of {fmtUsdCompact(b.notional)} across {plural(b.positions, "position")} in {plural(b.wallets, "wallet")}.
            </p>
          </>
        ) : (
          <>
            <span className={`num ${s.bigNum}`} data-band-text="calm">
              {fmtUsdCompact(b.notional)}
            </span>
            <p className="muted">
              of open interest tracked into {e.phrase} across {plural(b.positions, "position")} in {plural(b.wallets, "wallet")}, and <strong>none of it carries liq odds above 25%</strong>.
            </p>
          </>
        )}
      </div>
      <div className={s.stack} role="img" aria-label="Open interest by liq-odds band">
        {b.bands.map((x) =>
          x.notional > 0 ? <span key={x.band} data-band={x.band} style={{ flexGrow: x.notional }} title={`${BAND_LABEL[x.band]}: ${fmtUsdCompact(x.notional)}`} /> : null,
        )}
      </div>
      {b.expectedLiquidations !== undefined ? (
        <p className="small muted">
          The model expects <strong className="num">{b.expectedLiquidations.toFixed(1)}</strong> liquidations
          {b.expectedLiqUsd ? (
            <>
              {" "}
              (<span className="num">{fmtUsdCompact(b.expectedLiqUsd)}</span> of notional)
            </>
          ) : null}{" "}
          through the window, against <span className="num">{(b.expectedLiquidationsQuiet ?? 0).toFixed(2)}</span> on a quiet day.
        </p>
      ) : null}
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
            <dd className="tiny faint">{plural(x.positions, "position")}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function TopRisk({ b }: { b: BoardStats }) {
  // Riskiest first; drop rows the model rounds to nothing unless that's all there is.
  const all = [...(b.top ?? [])].sort((a, c) => c.withEvent - a.withEvent);
  const meaningful = all.filter((t) => t.withEvent >= 0.0001);
  const rows = (meaningful.length ? meaningful : all).slice(0, 8);
  if (!rows.length) return null;
  return (
    <div className="table-scroll" style={{ marginTop: 22 }}>
      <table className="table" style={{ minWidth: 480 }}>
        <caption className="sr-only">Riskiest tracked positions</caption>
        <thead>
          <tr>
            <th scope="col">Riskiest positions</th>
            <th scope="col" className="r">
              Notional
            </th>
            <th scope="col" className="r">
              Liq at
            </th>
            <th scope="col" className="r">
              Liq odds
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t, i) => (
            <tr key={i}>
              <th scope="row">
                <span className="row" style={{ "--gap": "7px" } as React.CSSProperties}>
                  <strong>{t.symbol}</strong>
                  <span className="side" data-side={t.side}>
                    {t.side}
                  </span>
                  <span className="num faint">{fmtLev(t.leverage)}</span>
                  <span className="num tiny faint">{t.wallet}</span>
                </span>
              </th>
              <td className="r num">{fmtUsdCompact(t.notional)}</td>
              <td className="r num">{fmtMove(t.side === "long" ? -t.distance : t.distance)}</td>
              <td className="r">
                <OddsPair withEvent={t.withEvent} quiet={t.quiet} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function bandRange(b: string) {
  return b === "calm" ? "< 1%" : b === "watch" ? "1–5%" : b === "danger" ? "5–25%" : "≥ 25%";
}

function Outcomes({ e }: { e: SlateEvent }) {
  const assets = Object.keys(e.jumpSd).filter((a) => (e.jumpSd[a] ?? 0) > 0);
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
                  {o.source === "kalshi" ? "Kalshi" : o.source === "polymarket" ? "Polymarket" : "Model"}
                </span>
              </th>
              <td className="r num">{fmtProb(o.prob)}</td>
              {assets.map((a) => {
                const m = moveFor(e, a, o);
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
        Market odds are read-only quotes from a public prediction-market board, shown as an input, not something you can buy here. Moves per outcome are modeled
        and scale with each asset&apos;s jump size.
      </p>
    </div>
  );
}
