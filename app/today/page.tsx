import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AddressForm } from "../_components/address-form";
import { ForgetBook } from "../_components/book/ForgetBook";
import { RiskMatrix, buildMatrix } from "../_components/book/RiskMatrix";
import { Countdown } from "../_components/Countdown";
import { Icon } from "../_components/Icon";
import { BoardCard } from "../_components/markets/BoardCard";
import { MarketLogo } from "../_components/markets/MarketLogo";
import { WalletMenu } from "../_components/trade/WalletMenu";
import { getSavedBook } from "../_lib/book";
import { getFedOdds, getMarketsView, kalshiShown, type MarketRow } from "../_lib/catalog";
import { demoView, getBoard, getCalendar, getUpcoming, type WalletView } from "../_lib/data";
import { band, BAND_LABEL, fmtDayEt, fmtDowEt, fmtEt, fmtIst, fmtLev, fmtMove, fmtMultiple, fmtPct, fmtPrice, fmtProb, fmtUsd, fmtUsdCompact, shortAddr } from "../_lib/format";
import { neutralizeHref } from "../_lib/links";
import type { SlateEvent } from "../_lib/model";
import { requestNow } from "../_lib/time";
import s from "./today.module.css";

export const metadata: Metadata = {
  title: "Today",
  description: "Your book into the next scheduled prints: the odds each one liquidates each position, and one tap to take that risk off.",
};

/*
 * Today is the command center. The order follows the trader's three
 * questions, the way a broker's home leads with *your* account (Robinhood,
 * Hyperliquid's portfolio) and a prediction market leads with the next event
 * (Polymarket, Kalshi):
 *   1. What is coming, and when?        → the next print, in the right rail
 *   2. What does it do to *my* book?     → the risk matrix, positions × prints
 *   3. What do I do about it?            → Neutralize on every row and cell
 * With no book saved on this device, the same card teaches by showing the
 * demo book (labelled), with the paste field and the wallet button above it.
 */
export default function TodayPage() {
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Today</span>
          <h1>
            Game day for your whole book. <span className="dim">Here&apos;s what&apos;s next.</span>
          </h1>
        </div>
        <Link href="/w/demo?tour=1" className="btn btn-sm">
          <Icon name="play" size={14} /> 30-second tour
        </Link>
      </header>

      <div className={s.command}>
        <Suspense fallback={<div className={`card ${s.book}`} style={{ minHeight: 420 }} aria-busy="true" />}>
          <BookCard />
        </Suspense>
        <aside className={s.rail} aria-label="Next print">
          <Suspense fallback={<div className="card" style={{ minHeight: 320 }} />}>
            <NextPrint />
          </Suspense>
          {kalshiShown() ? (
            <Suspense fallback={<div className="card" style={{ minHeight: 220 }} />}>
              <FedCard />
            </Suspense>
          ) : null}
        </aside>
      </div>

      <section className={s.section} aria-labelledby="next-h">
        <div className="section-head">
          <h2 id="next-h" className={s.h2}>
            Up next
          </h2>
          <Link href="/events" className="small link">
            Full calendar
          </Link>
        </div>
        <Suspense fallback={<div className={s.cards} style={{ minHeight: 190 }} />}>
          <UpNext />
        </Suspense>
      </section>

      <section className={s.section} aria-labelledby="movers-h">
        <div className="section-head">
          <h2 id="movers-h" className={s.h2}>
            What moved on Phoenix
          </h2>
          <Link href="/markets" className="small link">
            All markets
          </Link>
        </div>
        <Suspense fallback={<div className="card" style={{ minHeight: 280 }} />}>
          <Movers />
        </Suspense>
      </section>
    </div>
  );
}

/* ---------- 2 + 3: the book, and the button ---------- */

async function BookCard() {
  const now = await requestNow();
  const saved = await getSavedBook(now);
  if (saved?.res.ok && saved.res.data.wallet.positions.length) {
    return <Book view={saved.res.data} address={saved.address} now={now} mine />;
  }
  // Nothing saved (or nothing open): teach with the demo book, and say why.
  const note = !saved
    ? null
    : saved.res.ok
      ? `${shortAddr(saved.address)} has no open Phoenix positions, so here is the demo book.`
      : `${shortAddr(saved.address)}: ${saved.res.error.message}`;
  return (
    <section className={`card ${s.book}`} aria-labelledby="book-h">
      <div className={s.onboard}>
        <div className="stack" style={{ "--gap": "6px" } as React.CSSProperties}>
          <h2 id="book-h" className={s.bookTitle}>
            See your liq odds into every print
          </h2>
          <p className="small muted">
            Paste the wallet that owns your Phoenix account, or connect it. Read-only: nothing to sign until you act.
          </p>
        </div>
        <div className={s.onboardRow}>
          <div className={s.paste}>
            <AddressForm compact />
          </div>
          <span className="tiny faint">or</span>
          <WalletMenu primary={false} />
        </div>
        {note ? (
          <p className="tiny" data-band-text="watch" role="status">
            {note} {saved ? <ForgetBook /> : null}
          </p>
        ) : null}
      </div>
      <Book view={demoView()} address="demo" now={now} />
    </section>
  );
}

function Book({ view, address, now, mine }: { view: WalletView; address: string; now: number; mine?: boolean }) {
  const { wallet, exposures } = view;
  const { events, rows } = buildMatrix(wallet.positions, exposures, now);
  const top = rows[0];
  const worst = top && top.worst >= 0 ? { p: top.p, o: top.cells[top.worst]!, ev: events[top.worst]!.event } : null;
  const href = worst ? neutralizeHref(address, worst.p.id, worst.ev.slug) : undefined;
  const totalNotional = wallet.positions.reduce((a, p) => a + p.notional, 0);
  const Wrap = mine ? "section" : "div";
  return (
    <Wrap className={mine ? `card ${s.book}` : s.demo} aria-labelledby={mine ? "book-h" : undefined} data-tour="book">
      <div className={s.bookHead}>
        <div className="stack" style={{ "--gap": "4px" } as React.CSSProperties}>
          <span className="small faint row" style={{ "--gap": "8px" } as React.CSSProperties}>
            {mine ? (
              <>
                <span className="live-dot" aria-hidden="true" /> Your book · live from Phoenix
              </>
            ) : (
              <>Demo book · sample positions</>
            )}
          </span>
          {mine ? (
            <h2 id="book-h" className={`num ${s.bookTitle}`}>
              {wallet.label ?? shortAddr(wallet.address)}
            </h2>
          ) : null}
        </div>
        <dl className={s.facts}>
          <div>
            <dt>Equity</dt>
            <dd className="num">{fmtUsd(wallet.equity)}</dd>
          </div>
          <div>
            <dt>Notional</dt>
            <dd className="num">{fmtUsdCompact(totalNotional)}</dd>
          </div>
          <div>
            <dt>Positions</dt>
            <dd className="num">{wallet.positions.length}</dd>
          </div>
        </dl>
      </div>

      {worst ? (
        <div className={s.alarm} data-band={band(worst.o.withEvent)}>
          <p className={s.alarmText}>
            {worst.o.withEvent < 0.0001 ? (
              <>
                <strong>Nothing here is close.</strong> The most exposed position, the {worst.p.market} {worst.p.side}, has{" "}
                <span className="num">{fmtProb(worst.o.withEvent)}</span> liq odds through {worst.ev.phrase}.
              </>
            ) : (
              <>
                {mine ? "Your" : "The"}{" "}
                <strong>
                  {worst.p.market} {worst.p.side} {fmtLev(worst.p.leverage)}
                </strong>{" "}
                has{" "}
                <strong className="num" data-band-text={band(worst.o.withEvent)}>
                  {fmtProb(worst.o.withEvent)}
                </strong>{" "}
                liq odds through {worst.ev.phrase}, against <span className="num">{fmtProb(worst.o.quiet)}</span> on a quiet day
                {fmtMultiple(worst.o.withEvent, worst.o.quiet) ? <> ({fmtMultiple(worst.o.withEvent, worst.o.quiet)} the risk)</> : null}.
              </>
            )}
          </p>
          <div className={s.alarmAct}>
            <span className="chip chip-dot" data-band={band(worst.o.withEvent)}>
              {BAND_LABEL[band(worst.o.withEvent)]}
            </span>
            <span className="num small muted">
              in <Countdown to={worst.ev.at} serverNow={now} />
            </span>
            {href && worst.o.withEvent >= 0.0001 ? (
              <Link href={href} className="btn btn-primary btn-sm" prefetch={false}>
                Neutralize for {worst.ev.short} <Icon name="arrow" size={14} className="arrow" />
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}

      <RiskMatrix
        address={address}
        positions={wallet.positions}
        exposures={exposures}
        now={now}
        caption={`${mine ? "Your" : "Demo"} positions against the next releases: modeled liq odds through each`}
      />

      <div className={s.bookFoot}>
        <span className="tiny faint">Liq odds: the modeled chance price touches your liquidation level in the 90 minutes around each release. Tap a cell to neutralize it.</span>
        <span className="row wrap" style={{ "--gap": "8px" } as React.CSSProperties}>
          {mine ? <ForgetBook /> : null}
          <Link href={`/w/${encodeURIComponent(address)}`} className="btn btn-sm" prefetch={false}>
            {mine ? "Open full book" : "Open the demo book"} <Icon name="arrow" size={14} className="arrow" />
          </Link>
        </span>
      </div>
    </Wrap>
  );
}

/* ---------- 1: the next print ---------- */

async function NextPrint() {
  const now = await requestNow();
  const [next] = await getUpcoming(now);
  if (!next) return <div className="card card-pad">No macro print scheduled in the next two weeks.</div>;
  const board = await getBoard(next.slug);
  const b = board && !board.sample ? board.data : null;
  const sol = next.jumpSd.SOL;
  return (
    <section className={`card ${s.next}`} aria-labelledby="np-h">
      <div className={s.nextTop}>
        <span className="small faint row" style={{ "--gap": "8px" } as React.CSSProperties}>
          <span className="live-dot" aria-hidden="true" /> Next print
        </span>
        <h2 id="np-h" className={s.nextTitle}>
          {next.title}
        </h2>
        <span className="small faint num">
          {fmtDayEt(next.at)} · {fmtEt(next.at)} · {fmtIst(next.at)}
        </span>
        {next.also ? (
          <span className="tiny faint num">
            {next.also.label} {fmtEt(next.also.at)}
          </span>
        ) : null}
        <span className={`num ${s.clock}`}>
          <Countdown to={next.at} serverNow={now} />
        </span>
      </div>
      <dl className={s.nextStats}>
        <div>
          <dt>Typical SOL move</dt>
          <dd className="num">{sol ? `±${fmtPct(sol, 1)}` : "—"}</dd>
          <span className="tiny faint">1σ in the hour after</span>
        </div>
        <div>
          <dt>Phoenix OI at risk</dt>
          <dd className="num" data-band-text={b ? (b.notionalAbove25 ? "critical" : "calm") : undefined}>
            {b ? fmtUsdCompact(b.notionalAbove25) : "—"}
          </dd>
          <span className="tiny faint">{b ? "liq odds above 25%" : "at the pre-print snapshot"}</span>
        </div>
      </dl>
      <div className={s.nextFoot}>
        <Link href={`/e/${next.slug}`} className="btn btn-sm">
          Open the event <Icon name="arrow" size={14} className="arrow" />
        </Link>
        <Link href="/alerts" className="btn btn-sm btn-ghost">
          <Icon name="bell" size={14} /> Remind me
        </Link>
      </div>
    </section>
  );
}

async function FedCard() {
  await requestNow();
  const fed = await getFedOdds();
  if (!fed) return null;
  return (
    <div className={s.fed}>
      <span className="small faint">The rates path, priced</span>
      <BoardCard ev={fed} />
      <Link href="/markets/predictions" className="small link">
        Every prediction market on the slate
      </Link>
    </div>
  );
}

/* ---------- Event-first discovery: the next releases as cards ---------- */

async function UpNext() {
  const now = await requestNow();
  const events = (await getCalendar(now)).filter((e) => Date.parse(e.windowEnd) > now).slice(0, 6);
  if (!events.length) return <p className="muted">No scheduled events in the next two weeks.</p>;
  return (
    <ul className={s.cards}>
      {events.map((e) => (
        <li key={e.slug}>
          <EventCard e={e} now={now} />
        </li>
      ))}
    </ul>
  );
}

const KIND_LABEL: Record<SlateEvent["kind"], string> = { jobs: "Jobs", cpi: "Inflation", pce: "Inflation", fomc: "Rates", "fomc-presser": "Rates", earnings: "Earnings", gdp: "Growth", other: "Macro" };

function EventCard({ e, now }: { e: SlateEvent; now: number }) {
  // The asset this release moves most, and by how much (the model's 1σ release jump): a judge-readable "why care".
  const [sym, sd] = Object.entries(e.jumpSd).sort((a, b) => b[1] - a[1])[0] ?? [];
  const macro = e.kind !== "earnings";
  return (
    <Link href={`/e/${e.slug}`} className={`card ${s.evCard}`} prefetch={false}>
      <span className={s.evTop}>
        <span className="chip" data-tone={macro ? "accent" : undefined}>
          {KIND_LABEL[e.kind]}
        </span>
        {macro ? (
          <span className={s.impact} title="High impact: a scheduled macro release" aria-label="High impact">
            <i />
            <i />
            <i />
          </span>
        ) : (
          <span className={s.impact} data-level="2" title="Medium impact: moves one equity perp" aria-label="Medium impact">
            <i />
            <i />
            <i />
          </span>
        )}
      </span>
      <span className={s.evTitle}>{e.title}</span>
      <span className="tiny faint num">
        {fmtDowEt(e.at)} {fmtDayEt(e.at).replace(/^\w+, /, "")} · {fmtEt(e.at)}
      </span>
      {sym && sd ? (
        <span className="tiny muted num" title={`Modeled 1σ move in ${sym} in the hour after the release`}>
          Typical move: {sym} ±{fmtPct(sd, 1)}
        </span>
      ) : null}
      <span className={`num ${s.evFoot}`}>
        <Countdown to={e.at} serverNow={now} />
      </span>
    </Link>
  );
}

/* ---------- Market pulse ---------- */

async function Movers() {
  const now = await requestNow();
  const view = await getMarketsView(now);
  const live = view.rows.filter((r) => r.change24h !== null && r.oiUsd > 5_000);
  const up = [...live].sort((a, b) => b.change24h! - a.change24h!).slice(0, 5);
  const down = [...live].sort((a, b) => a.change24h! - b.change24h!).slice(0, 5);
  const crowded = [...live].sort((a, b) => Math.abs(b.fundingApr ?? 0) - Math.abs(a.fundingApr ?? 0)).slice(0, 5);
  return (
    <div className={s.movers}>
      <MoverList title="Up most, 24h" rows={up} value={(r) => fmtMove(r.change24h!, 1)} tone={() => "up"} />
      <MoverList title="Down most, 24h" rows={down} value={(r) => fmtMove(r.change24h!, 1)} tone={() => "down"} />
      <MoverList
        title="Most crowded (funding APR)"
        rows={crowded}
        value={(r) => fmtPct(r.fundingApr ?? 0, 0)}
        tone={(r) => ((r.fundingApr ?? 0) >= 0 ? "" : "down")}
      />
    </div>
  );
}

function MoverList({ title, rows, value, tone }: { title: string; rows: MarketRow[]; value: (r: MarketRow) => string; tone: (r: MarketRow) => string }) {
  return (
    <div className={`card ${s.moverCard}`}>
      <h3 className={s.moverTitle}>{title}</h3>
      <ol className={s.moverList}>
        {rows.map((r) => (
          <li key={r.symbol}>
            <Link href={`/markets/${encodeURIComponent(r.symbol)}`} className={s.moverRow} prefetch={false}>
              <MarketLogo symbol={r.symbol} uri={r.logoUri} color={r.color} size={18} />
              <span className={s.moverSym}>{r.symbol}</span>
              <span className="num small faint">{r.mark !== null ? fmtPrice(r.mark) : ""}</span>
              <span className={`num small ${tone(r)}`}>{value(r)}</span>
            </Link>
          </li>
        ))}
      </ol>
    </div>
  );
}
