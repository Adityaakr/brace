import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Countdown } from "../_components/Countdown";
import { Icon } from "../_components/Icon";
import { BoardCard } from "../_components/markets/BoardCard";
import { MarketLogo } from "../_components/markets/MarketLogo";
import { Slate, SlateSkeleton } from "../_components/Slate";
import { getFedOdds, getMarketsView, kalshiShown, type MarketRow } from "../_lib/catalog";
import { demoView, getBoard, getCalendar, getUpcoming } from "../_lib/data";
import { band, fmtDayEt, fmtEt, fmtIst, fmtMove, fmtPct, fmtPrice, fmtProb, fmtUsdCompact } from "../_lib/format";
import { requestNow } from "../_lib/time";
import s from "./today.module.css";

export const metadata: Metadata = {
  title: "Today",
  description: "The next print, the open interest at risk into it, what the market prices, and what moved.",
};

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
        <div className="row wrap" style={{ "--gap": "8px" } as React.CSSProperties}>
          <Link href="/w/demo?tour=1" className="btn btn-sm">
            <Icon name="play" size={14} /> 30-second tour
          </Link>
          <Link href="/risk" className="btn btn-primary btn-sm">
            Check a wallet
          </Link>
        </div>
      </header>

      <div className={s.grid} data-single={kalshiShown() ? undefined : ""}>
        <Suspense fallback={<div className={`card ${s.next}`} style={{ minHeight: 300 }} />}>
          <NextPrint />
        </Suspense>
        {kalshiShown() ? (
          <Suspense fallback={<div className="card" style={{ minHeight: 300 }} />}>
            <FedCard />
          </Suspense>
        ) : null}
      </div>

      <section className={s.section} aria-labelledby="week-h">
        <div className="section-head">
          <h2 id="week-h" className={s.h2}>
            This week&apos;s slate
          </h2>
          <Link href="/events" className="small link">
            Full calendar
          </Link>
        </div>
        <Suspense fallback={<SlateSkeleton rows={4} />}>
          <Week />
        </Suspense>
      </section>

      <section className={s.section} aria-labelledby="movers-h">
        <div className="section-head">
          <h2 id="movers-h" className={s.h2}>
            What moved on Phoenix
          </h2>
          <Link href="/markets" className="small link">
            All 115 markets
          </Link>
        </div>
        <Suspense fallback={<div className="card" style={{ minHeight: 280 }} />}>
          <Movers />
        </Suspense>
      </section>
    </div>
  );
}

async function NextPrint() {
  const now = await requestNow();
  const [next] = await getUpcoming(now);
  if (!next) return <div className={`card card-pad ${s.next}`}>No macro print scheduled in the next two weeks.</div>;
  const board = await getBoard(next.slug);
  const b = board && !board.sample ? board.data : null;
  // The demo book through this event: a concrete "what it does to a 20x long".
  const x = demoView().exposures.find((e) => e.event.slug === next.slug);
  const top = x?.odds[0];
  return (
    <section className={`card ${s.next}`} aria-labelledby="next-h">
      <div className={s.nextTop}>
        <span className="small faint row" style={{ "--gap": "8px" } as React.CSSProperties}>
          <span className="live-dot" aria-hidden="true" /> Next print
        </span>
        <h2 id="next-h" className={s.nextTitle}>
          {next.title}
        </h2>
        <span className="small faint num">
          {fmtDayEt(next.at)} · {fmtEt(next.at)} · {fmtIst(next.at)}
          {next.also ? ` · ${next.also.label} ${fmtEt(next.also.at)}` : ""}
        </span>
        <span className={`num ${s.clock}`}>
          <Countdown to={next.at} serverNow={now} />
        </span>
      </div>
      <dl className={s.nextStats}>
        <div>
          <dt>At risk on Phoenix</dt>
          <dd className="num" data-band-text={b ? (b.notionalAbove25 ? "critical" : "calm") : undefined}>
            {b ? fmtUsdCompact(b.notionalAbove25) : "—"}
          </dd>
          <span className="tiny faint">{b ? `of ${fmtUsdCompact(b.notional)} carries liq odds above 25%` : "published with the pre-print snapshot"}</span>
        </div>
        <div>
          <dt>Expected liquidations</dt>
          <dd className="num">{b?.expectedLiquidations !== undefined ? b.expectedLiquidations.toFixed(1) : "—"}</dd>
          <span className="tiny faint">{b ? `across ${b.wallets} wallets, modeled` : "modeled across every open position"}</span>
        </div>
        <div>
          <dt>A SOL long at 20x</dt>
          <dd className="num" data-band-text={top ? band(top.withEvent) : undefined}>
            {top ? fmtProb(top.withEvent) : "—"}
          </dd>
          <span className="tiny faint">{top ? `liq odds, vs ${fmtProb(top.quiet)} on a quiet day` : "demo book"}</span>
        </div>
      </dl>
      <div className={s.nextFoot}>
        <Link href={`/e/${next.slug}`} className="btn btn-primary btn-sm">
          Open the board <Icon name="arrow" size={14} className="arrow" />
        </Link>
        <Link href={`/w/demo?e=${next.slug}`} className="btn btn-sm">
          What it does to the demo book
        </Link>
      </div>
    </section>
  );
}

async function FedCard() {
  await requestNow();
  const fed = await getFedOdds();
  if (!fed) {
    return (
      <div className="card card-pad">
        <p className="small muted">Kalshi&apos;s Fed board is not answering right now.</p>
      </div>
    );
  }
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

async function Week() {
  const now = await requestNow();
  const events = (await getCalendar(now)).filter((e) => Date.parse(e.windowEnd) > now).slice(0, 6);
  if (!events.length) return <p className="muted">No scheduled events in the next two weeks.</p>;
  return <Slate events={events} now={now} hrefFor={(e) => `/e/${e.slug}`} />;
}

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
            <MarketLogo symbol={r.symbol} uri={r.logoUri} color={r.color} size={18} />
            <span className={s.moverSym}>{r.symbol}</span>
            <span className="num small faint">{r.mark !== null ? fmtPrice(r.mark) : ""}</span>
            <span className={`num small ${tone(r)}`}>{value(r)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
