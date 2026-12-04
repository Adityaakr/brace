import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Countdown } from "../_components/Countdown";
import { Icon } from "../_components/Icon";
import { getMarketsView, getPredictionsView, kalshiShown, SERIES_FOR, type BoardEvent, type MarketRow } from "../_lib/catalog";
import { getCalendar } from "../_lib/data";
import { band, fmtDayEt, fmtEt, fmtIst, fmtMove, fmtPct, fmtPrice, fmtProb } from "../_lib/format";
import { getSavedBook } from "../_lib/book";
import { Impact, typicalMove } from "../_components/Impact";
import type { EventExposure, SlateEvent } from "../_lib/model";
import { phaseOf } from "../_lib/phase";
import { requestNow } from "../_lib/time";
import s from "./events.module.css";

export const metadata: Metadata = {
  title: "Events",
  description: "Every scheduled event that moves a Phoenix perp: jobs, CPI, the Fed and its press conference, earnings on equity perps, and what Kalshi prices for each.",
};

const FILTERS = [
  { k: "all", label: "All" },
  { k: "macro", label: "Macro" },
  { k: "earnings", label: "Earnings" },
  { k: "markets", label: "Priced on Kalshi" },
] as const;
type FilterKey = (typeof FILTERS)[number]["k"];


export default function EventsPage({ searchParams }: PageProps<"/events">) {
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Events</span>
          <h1>
            The fixture list. <span className="dim">Every print that moves a perp.</span>
          </h1>
          <p>
            Macro releases from the BLS and the Fed, earnings on every Phoenix equity perp, and what prediction markets price for each. Times in ET and
            IST. Open an event for its board and what it does to a book.
          </p>
        </div>
      </header>
      <Suspense fallback={<div className="card" style={{ minHeight: 560 }} aria-busy="true" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: PageProps<"/events">["searchParams"] }) {
  const [now, sp] = await Promise.all([requestNow(), searchParams]);
  // With Kalshi hidden (KALSHI_PUBLIC_DISPLAY=0) the "Priced on Kalshi" view and column go away.
  const kalshi = kalshiShown();
  const filters = FILTERS.filter((f) => kalshi || f.k !== "markets");
  const k: FilterKey = filters.some((f) => f.k === sp.k) ? (sp.k as FilterKey) : "all";
  const [events, markets, preds, saved] = await Promise.all([getCalendar(now), getMarketsView(now), getPredictionsView(), getSavedBook(now)]);
  // Events that move the book saved on this device, with its worst liq odds: the calendar becomes personal.
  const book = new Map<string, EventExposure>();
  if (saved?.res.ok) for (const x of saved.res.data.exposures) if (x.odds.length) book.set(x.event.slug, x);
  const bySeries = new Map<string, BoardEvent>();
  for (const g of preds?.groups ?? []) for (const e of g.events) if (!bySeries.has(e.series)) bySeries.set(e.series, e);
  const bySymbol = new Map(markets.rows.map((r) => [r.symbol, r]));
  const priced = (e: SlateEvent) => (SERIES_FOR[e.kind] ? bySeries.get(SERIES_FOR[e.kind]!) : undefined);

  const shown = events.filter((e) =>
    k === "all" ? true : k === "macro" ? e.kind !== "earnings" : k === "earnings" ? e.kind === "earnings" : Boolean(priced(e)),
  );
  const days = new Map<string, SlateEvent[]>();
  for (const e of shown) {
    const d = fmtDayEt(e.at);
    days.set(d, [...(days.get(d) ?? []), e]);
  }
  const counts = {
    all: events.length,
    macro: events.filter((e) => e.kind !== "earnings").length,
    earnings: events.filter((e) => e.kind === "earnings").length,
    markets: events.filter((e) => priced(e)).length,
  };

  return (
    <div className="stack" style={{ "--gap": "24px" } as React.CSSProperties}>
      <nav className="seg" aria-label="Event type">
        {filters.map((f) => (
          <Link key={f.k} href={f.k === "all" ? "/events" : `/events?k=${f.k}`} aria-current={k === f.k ? "page" : undefined} scroll={false}>
            {f.label} <span className="num faint">{counts[f.k]}</span>
          </Link>
        ))}
      </nav>

      {shown.length === 0 ? <p className="muted">Nothing scheduled in this view for the next two weeks.</p> : null}

      {[...days.entries()].map(([day, list]) => (
        <section key={day} className={s.day} aria-label={day}>
          <h2 className={s.dayHead}>
            <span>{day}</span>
            <span className="faint num tiny">{list.length === 1 ? "1 event" : `${list.length} events`}</span>
          </h2>
          <ol className={s.list}>
            {list.map((e) => (
              <EventRow
                key={e.slug}
                e={e}
                now={now}
                market={priced(e)}
                perp={e.kind === "earnings" ? bySymbol.get(e.short) : undefined}
                mine={book.get(e.slug)}
              />
            ))}
          </ol>
        </section>
      ))}

      <p className="tiny faint">
        Sources: BLS and Federal Reserve calendars (linked on each event), earnings dates from Phoenix market metadata
        {kalshi ? ", odds from Kalshi's public market data" : ""}. Times are the scheduled release; the liq-odds window opens 30 minutes before.
      </p>
    </div>
  );
}

const KIND_TAG: Record<SlateEvent["kind"], string> = {
  jobs: "Jobs",
  cpi: "Inflation",
  fomc: "Rates",
  "fomc-presser": "Rates",
  pce: "Inflation",
  gdp: "Growth",
  earnings: "Earnings",
  other: "Event",
};

function EventRow({ e, now, market, perp, mine }: { e: SlateEvent; now: number; market?: BoardEvent; perp?: MarketRow; mine?: EventExposure }) {
  const phase = phaseOf(e, now);
  const move = typicalMove(e);
  return (
    <li className={s.item} data-phase={phase}>
      <Link href={`/e/${e.slug}`} className={s.row}>
        <span className={s.time}>
          <span className="num">{fmtEt(e.at)}</span>
          <span className="num tiny faint">{fmtIst(e.at)}</span>
        </span>
        <span className={s.main}>
          <span className={s.titleRow}>
            <Impact kind={e.kind} />
            <span className={s.tag} data-kind={e.kind === "earnings" ? "earnings" : "macro"}>
              {KIND_TAG[e.kind]}
            </span>
            <span className={s.title}>{e.title}</span>
            {mine ? (
              <span className="chip chip-dot" data-band={band(mine.maxOdds)} title={`Worst liq odds in your book through ${e.phrase}`}>
                Your book {fmtProb(mine.maxOdds)}
              </span>
            ) : null}
          </span>
          <span className="small faint">
            {e.kind === "earnings" ? `${e.short} perp on Phoenix${perp?.mark ? ` · ${fmtPrice(perp.mark)}` : ""}${perp?.change24h != null ? ` (${fmtMove(perp.change24h, 1)} 24h)` : ""}` : e.detail}
            {e.also ? ` · ${e.also.label} ${fmtEt(e.also.at)}` : ""}
          </span>
          {move ? (
            <span className="tiny faint num">
              Typical move {move[0]} ±{fmtPct(move[1], 1)} in the hour after
            </span>
          ) : null}
          {market ? (
            <span className={s.market}>
              <span className="tiny faint">Kalshi</span>
              {market.kind === "ladder" && market.median ? (
                <span className="small">
                  median <span className="num">{market.median}</span>
                </span>
              ) : (
                market.lines.slice(0, 2).map((l) => (
                  <span key={l.label} className="small">
                    {l.label} <span className="num">{Math.round(l.p * 100)}%</span>
                  </span>
                ))
              )}
            </span>
          ) : null}
        </span>
        <span className={s.when}>
          {phase === "live" ? (
            <span className="chip" data-band="critical">
              In window
            </span>
          ) : phase === "done" ? (
            <span className="small faint">Released</span>
          ) : (
            <Countdown to={e.at} serverNow={now} className="num small" />
          )}
          <Icon name="arrow" size={16} className={s.arrow} />
        </span>
      </Link>
    </li>
  );
}
