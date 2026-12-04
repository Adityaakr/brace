import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CATEGORY_LABEL, type CalendarRow } from "@/lib/calendar";
import { SOURCE_LABEL } from "@/lib/crowd";
import { Countdown } from "../_components/Countdown";
import { savedBookAddress } from "../_lib/book";
import { filterOf, getHub, HUB_FILTERS, type HubRow } from "../_lib/eventshub";
import { band, fmtDayEt, fmtEt, fmtPct, fmtProb } from "../_lib/format";
import { eventHref, tradeHref } from "../_lib/links";
import { requestNow } from "../_lib/time";
import s from "./events.module.css";

export const metadata: Metadata = {
  title: "Events",
  description:
    "Every scheduled event that moves a Phoenix perp: central banks, inflation and jobs, Treasury supply, earnings, token unlocks, commodities, politics and sports, with the crowd's odds and the liq odds each carries.",
};

export default function EventsPage({ searchParams }: PageProps<"/events">) {
  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>The fixture list: every event that moves a perp</h1>
          <p>Central banks, prints, auctions, earnings, unlocks, commodities, politics and sports for the next 60 days, each with what the crowd prices and what it does to Phoenix.</p>
        </div>
      </header>
      <Suspense fallback={<div className="box" style={{ minHeight: 720 }} aria-busy="true" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const DAY = 86_400_000;

async function Body({ searchParams }: { searchParams: PageProps<"/events">["searchParams"] }) {
  const [now, sp, book] = await Promise.all([requestNow(), searchParams, savedBookAddress()]);
  const k = filterOf(typeof sp.cat === "string" ? sp.cat : typeof sp.k === "string" ? sp.k : undefined);
  const high = sp.imp === "high";
  const hub = await getHub(now, book);
  const f = HUB_FILTERS.find((x) => x.k === k)!;
  const shown = hub.rows.filter((h) => (!f.cats || (f.cats as readonly string[]).includes(h.row.category)) && (!high || h.row.impact === "high"));
  const days: { day: string; rows: HubRow[] }[] = [];
  for (const h of shown) {
    const d = fmtDayEt(new Date(h.row.at).toISOString());
    const last = days.at(-1);
    if (last?.day === d) last.rows.push(h);
    else days.push({ day: d, rows: [h] });
  }
  const next = hub.rows.find((h) => h.row.impact === "high" && h.row.at > now);
  const href = (cat: string, imp = high) => {
    const q = new URLSearchParams();
    if (cat !== "all") q.set("cat", cat);
    if (imp) q.set("imp", "high");
    const qs = q.toString();
    return qs ? `/events?${qs}` : "/events";
  };

  return (
    <>
      <dl className={s.strip}>
        <div>
          <dt>Next high impact</dt>
          <dd>
            {next ? (
              <Link href={eventHref(next.row)}>
                {next.row.short} · <Countdown to={new Date(next.row.at).toISOString()} serverNow={now} className="num" />
              </Link>
            ) : (
              "—"
            )}
          </dd>
        </div>
        <div>
          <dt>High impact, next 7 days</dt>
          <dd className="num">{hub.highThisWeek}</dd>
        </div>
        <div>
          <dt>On the calendar</dt>
          <dd className="num">{hub.rows.filter((h) => h.row.at > now).length}</dd>
        </div>
        <div>
          <dt>Touching your book</dt>
          <dd className="num">{book ? hub.touchingBook : <span className="faint">sign in</span>}</dd>
        </div>
      </dl>

      <div className="box">
        <div className={s.toolbar}>
          <nav className="pills" aria-label="Event categories">
            {HUB_FILTERS.map((x) =>
              hub.counts[x.k] || x.k === "all" ? (
                <Link key={x.k} href={href(x.k)} aria-current={k === x.k ? "page" : undefined} scroll={false}>
                  {x.label} <span className="n">{hub.counts[x.k]}</span>
                </Link>
              ) : null,
            )}
          </nav>
          <Link href={href(k, !high)} className={s.toggle} aria-pressed={high} scroll={false}>
            <span className="imp" data-imp="high" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            High impact only
          </Link>
        </div>

        {days.length === 0 ? (
          <div className="empty">
            <strong>Nothing scheduled in this view for the next 60 days.</strong>
            <p>
              <Link href="/events" className="link">
                Show every event
              </Link>
            </p>
          </div>
        ) : (
          <div className={s.days}>
            {days.map((d) => (
              <section key={d.day} aria-label={d.day} className={s.day}>
                <h2 className={s.dayHead}>
                  <span>{d.day}</span>
                  <span className="tiny faint num">{d.rows.length === 1 ? "1 event" : `${d.rows.length} events`}</span>
                </h2>
                <ol className={s.list}>
                  {d.rows.map((h) => (
                    <Row key={h.row.id} h={h} now={now} />
                  ))}
                </ol>
              </section>
            ))}
          </div>
        )}
      </div>
      <p className="tiny faint">
        Sources on each event: the Fed, BLS, BEA, Treasury, central banks, company and Phoenix metadata, DefiLlama unlocks, EIA, league schedules. Crowd odds from
        Polymarket and Hyperliquid. Liq odds are modeled: isolated, 20x or the market max, worst side, through the release window. Times in ET.
      </p>
    </>
  );
}

function Row({ h, now }: { h: HubRow; now: number }) {
  const r: CalendarRow = h.row;
  const at = new Date(r.at).toISOString();
  const done = (r.endAt ?? r.at) + 3600_000 < now;
  const live = !done && r.at - 30 * 60_000 <= now;
  return (
    <li className={s.item} data-done={done ? "" : undefined}>
      <span className={s.time}>
        <span className="num">{r.timeKnown ? fmtEt(at).replace(" ET", "") : "All day"}</span>
        <span className="imp" data-imp={r.impact} aria-label={`${r.impact} impact`}>
          <i />
          <i />
          <i />
        </span>
      </span>
      <span className={s.main}>
        <span className={s.titleRow}>
          <Link href={eventHref(r)} className={s.title} prefetch={false}>
            {r.title}
          </Link>
          <span className="tag">{CATEGORY_LABEL[r.category]}</span>
          {h.mine ? (
            <span className="tag" data-tone={band(h.mine.odds) === "calm" ? "accent" : "danger"} title="Worst modeled liq odds among your positions through it">
              Your book {fmtProb(h.mine.odds)}
            </span>
          ) : null}
        </span>
        <span className={s.sub}>
          {r.consensus ? (
            <span>
              Consensus <span className="num">{r.consensus}</span>
              {r.prior ? (
                <>
                  {" "}
                  · prior <span className="num">{r.prior}</span>
                </>
              ) : null}
            </span>
          ) : r.note ? (
            <span>{r.note}</span>
          ) : null}
          {h.crowd ? (
            <span className={s.crowd}>
              {SOURCE_LABEL[h.crowd.source as keyof typeof SOURCE_LABEL] ?? h.crowd.source} <strong>{h.crowd.headline}</strong>
            </span>
          ) : null}
        </span>
      </span>
      <span className={s.lead}>
        {h.lead ? (
          <>
            <Link href={tradeHref(h.lead.symbol)} prefetch={false} className={s.leadSym}>
              {h.lead.symbol}
            </Link>
            <span className="num tiny">±{fmtPct(h.lead.move, 1)}</span>
            {h.lead.odds20 !== null ? (
              <span className="num tiny" data-band-text={band(h.lead.odds20)} title="Isolated liq odds at 20x (or max), worst side">
                {fmtProb(h.lead.odds20)} liq
              </span>
            ) : null}
            {h.marketsMoved > 1 ? <span className="tiny faint">+{h.marketsMoved - 1} more</span> : null}
          </>
        ) : (
          <span className="tiny faint">No Phoenix market</span>
        )}
      </span>
      <span className={s.when}>
        {done ? (
          <span className="tiny faint">Released</span>
        ) : live ? (
          <span className="tag" data-tone="danger">
            Live
          </span>
        ) : r.at - now < 7 * DAY ? (
          <Countdown to={at} serverNow={now} className="num small" />
        ) : (
          <span className="tiny faint num">{Math.round((r.at - now) / DAY)}d</span>
        )}
      </span>
    </li>
  );
}
