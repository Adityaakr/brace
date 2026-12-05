import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CATEGORY_LABEL, type CalendarRow } from "@/lib/calendar";
import { SOURCE_LABEL } from "@/lib/crowd";
import { AskBrace } from "../_components/events/AskBrace";
import { CrowdOutcomes, Delta, Forecast, History, Meaning, PerpRows, Venue } from "../_components/events/parts";
import { Countdown } from "../_components/Countdown";
import { savedBookAddress } from "../_lib/book";
import { dayKey, LEV_CHOICES, levLabel, levOf, meaning, noCrowdNote, pickOdds, riskiest, type Lev } from "../_lib/eventinsight";
import { filterOf, getHub, HUB_FILTERS, inFilter, type HubFilter, type HubRow } from "../_lib/eventshub";
import { band, fmtDayEt, fmtEt, fmtIst, fmtLev, fmtPct, fmtProb, fmtUsdCompact, plural } from "../_lib/format";
import { eventHref } from "../_lib/links";
import { requestNow } from "../_lib/time";
import { about, PerpHead } from "./detail";
import s from "./events.module.css";
import { LazyRow } from "./LazyRow";

export const metadata: Metadata = {
  title: "Events",
  description:
    "Every scheduled event that moves a Phoenix perp: central banks, inflation and jobs, Treasury supply, earnings, token unlocks, commodities, politics and sports, with the crowd's odds and how they moved, forecasts against the last print, past reactions and the liq odds each carries at your leverage.",
};

export default function EventsPage({ searchParams }: PageProps<"/events">) {
  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>The fixture list</h1>
          <p>
            Every scheduled event that moves a Phoenix perp for the next 60 days: when it lands, what the crowd and forecasters expect, how far it moved markets before, and what it
            does to a position at your leverage.
          </p>
        </div>
      </header>
      <Suspense fallback={<div className="box" style={{ minHeight: 900 }} aria-busy="true" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const DAY = 86_400_000;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

type Phase = "upcoming" | "live" | "done";
function phaseOf(r: CalendarRow, now: number): Phase {
  if ((r.endAt ?? r.at) + 3600_000 < now) return "done";
  return r.at - 30 * 60_000 <= now ? "live" : "upcoming";
}

async function Body({ searchParams }: { searchParams: PageProps<"/events">["searchParams"] }) {
  const [now, sp, book] = await Promise.all([requestNow(), searchParams, savedBookAddress()]);
  const k = filterOf(one(sp.cat) ?? one(sp.k));
  const high = sp.imp === "high";
  const lev = levOf(one(sp.lev));
  // The list follows the strip: the next two weeks, the rest of the 60 days one tap away.
  const all = sp.span === "60";
  const hub = await getHub(now, book);
  // What the list can show: released in the last day, then everything ahead in the next two weeks (or 60 days).
  const inWindow = (h: HubRow) => phaseOf(h.row, now) === "done" || all || h.row.at - now < 14 * DAY;
  const windowed = hub.rows.filter((h) => inWindow(h) && (!high || h.row.impact === "high"));
  const counts = Object.fromEntries(HUB_FILTERS.map((f) => [f.k, windowed.filter((h) => inFilter(h.row, f.k)).length])) as Record<HubFilter, number>;
  const shown = hub.rows.filter((h) => inFilter(h.row, k) && (!high || h.row.impact === "high"));

  const href = (o: { cat?: HubFilter; imp?: boolean; lev?: Lev; span?: boolean; hash?: string } = {}) => {
    const q = new URLSearchParams();
    const cat = o.cat ?? k;
    const imp = o.imp ?? high;
    const l = o.lev ?? lev;
    if (cat !== "all") q.set("cat", cat);
    if (imp) q.set("imp", "high");
    if (l !== 20) q.set("lev", String(l));
    if (o.span ?? all) q.set("span", "60");
    const qs = q.toString();
    return `/events${qs ? `?${qs}` : ""}${o.hash ?? ""}`;
  };

  const released = shown.filter((h) => phaseOf(h.row, now) === "done");
  const ahead = shown.filter((h) => phaseOf(h.row, now) !== "done");
  const featured = ahead.find((h) => h.row.impact === "high") ?? null;
  const listed = all ? ahead : ahead.filter((h) => h.row.at - now < 14 * DAY);
  const later = ahead.length - listed.length;
  const days: { key: string; label: string; rows: HubRow[] }[] = [];
  for (const h of listed) {
    // Anything already under way (a sports week, a multi-day summit) leads as one group, not under the day it began.
    const on = h.row.at <= now;
    const key = on ? "now" : dayKey(h.row.at);
    const last = days.at(-1);
    if (last?.key === key) last.rows.push(h);
    else days.push({ key, label: on ? "Under way" : fmtDayEt(new Date(h.row.at).toISOString()), rows: [h] });
  }
  const shownDays = new Set(days.map((d) => d.key));

  // The riskiest market at this leverage through anything in the next seven days.
  let worst: { h: HubRow; sym: string; p: number; at: number } | null = null;
  for (const h of hub.rows) {
    if (h.row.at < now || h.row.at - now > 7 * DAY) continue;
    const r = riskiest(h.perps, lev);
    if (r && (!worst || r.odds.worst > worst.p)) worst = { h, sym: r.line.symbol, p: r.odds.worst, at: r.odds.leverage };
  }

  return (
    <>
      <section className={`box ${s.week}`} aria-labelledby="week-h">
        <div className={s.weekHead}>
          <h2 id="week-h">The next two weeks</h2>
          <dl className={s.kpis}>
            <div>
              <dt>High impact, 7 days</dt>
              <dd className="num">{hub.highThisWeek}</dd>
            </div>
            <div>
              <dt>Events, 14 days</dt>
              <dd className="num">{hub.rows.filter((h) => phaseOf(h.row, now) !== "done" && h.row.at - now < 14 * DAY).length}</dd>
            </div>
            <div>
              <dt>Riskiest at {levLabel(lev)}, 7 days</dt>
              <dd>
                {worst ? (
                  <Link href={eventHref(worst.h.row)} prefetch={false}>
                    <span data-band-text={band(worst.p)} className="num">
                      {worst.sym} {fmtProb(worst.p)}
                    </span>{" "}
                    <span className="faint">· {worst.h.row.title}</span>
                  </Link>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div>
              <dt>Touching your book</dt>
              <dd className="num">{book ? hub.touchingBook : <span className="faint">sign in</span>}</dd>
            </div>
          </dl>
        </div>
        <ol className={s.days14} aria-label="Next fourteen days by impact">
          {hub.week.map((c) => {
            const on = shownDays.has(c.key);
            const body = (
              <>
                <span className={s.dow}>{c.dow}</span>
                <span className={`num ${s.dnum}`}>{c.date}</span>
                <span className={s.heat} aria-hidden="true">
                  <span style={{ opacity: c.heat ? 0.25 + c.heat * 0.75 : 0, width: `${Math.round(c.heat * 100)}%` }} data-high={c.high ? "" : undefined} />
                </span>
                <span className={s.dtop}>
                  {c.top.length ? (
                    c.top.map((t, i) => (
                      <span key={i} data-imp={t.impact}>
                        {t.short}
                      </span>
                    ))
                  ) : (
                    <span className={s.quiet}>Quiet</span>
                  )}
                </span>
                <span className={`num ${s.dcount}`}>{c.count ? plural(c.count, "event") : ""}</span>
              </>
            );
            const label = `${c.dow} ${c.month} ${c.date}: ${c.count ? `${plural(c.count, "event")}${c.high ? `, ${c.high} high impact` : ""}` : "quiet"}`;
            return (
              <li key={c.key} data-today={c.today ? "" : undefined}>
                {on ? (
                  <a href={`#d-${c.key}`} aria-label={label}>
                    {body}
                  </a>
                ) : (
                  <span aria-label={label} data-off="">
                    {body}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </section>

      {featured ? <Featured h={featured} lev={lev} now={now} /> : null}

      <section className={`box ${s.cal}`} aria-labelledby="cal-h">
        <h2 id="cal-h" className="sr-only">
          Calendar
        </h2>
        <div className={s.toolbar}>
          <nav className="pills" aria-label="Event categories">
            {HUB_FILTERS.map((x) =>
              counts[x.k] || x.k === "all" || x.k === k ? (
                <Link key={x.k} href={href({ cat: x.k })} aria-current={k === x.k ? "page" : undefined} scroll={false}>
                  {x.label} <span className="n">{counts[x.k]}</span>
                </Link>
              ) : null,
            )}
          </nav>
          <div className={s.tools}>
            <Link href={href({ imp: !high })} className={s.toggle} aria-pressed={high} scroll={false}>
              <span className="imp" data-imp="high" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              High impact only
            </Link>
            <div className={s.lev}>
              <span id="lev-l" className="tiny faint">
                Liq odds at
              </span>
              <nav className="seg" aria-labelledby="lev-l">
                {LEV_CHOICES.map((l) => (
                  <Link key={l} href={href({ lev: l })} aria-current={lev === l ? "page" : undefined} scroll={false} prefetch={false}>
                    {l === "max" ? "Max" : `${l}x`}
                  </Link>
                ))}
              </nav>
            </div>
          </div>
        </div>

        <div className={s.colhead} aria-hidden="true">
          <span>Time ET</span>
          <span>Event · what is expected</span>
          <span>Moves most</span>
          <span>Liq {lev === "max" ? "max" : `${lev}x`}</span>
          <span>Starts in</span>
        </div>
        {released.length ? (
          <details className={s.past}>
            <summary>
              Released in the last day <span className="num faint">{released.length}</span>
            </summary>
            <ol className={s.list} aria-label="Released in the last day">
              {released.map((h) => (
                <Row key={h.row.id} h={h} now={now} lev={lev} />
              ))}
            </ol>
          </details>
        ) : null}

        {days.length === 0 ? (
          <div className="empty">
            <strong>
              {later
                ? `Nothing in this view for the next two weeks; ${plural(later, "event")} later in the 60 days.`
                : high
                  ? "No high-impact event in this view for the next 60 days."
                  : "Nothing scheduled in this view for the next 60 days."}
            </strong>
            <p>
              {later ? (
                <Link href={href({ span: true })} className="link" scroll={false}>
                  Show the next 60 days
                </Link>
              ) : null}
              {later && (high || k !== "all") ? " · " : null}
              {high ? (
                <Link href={href({ imp: false })} className="link" scroll={false}>
                  Show every impact
                </Link>
              ) : null}
              {high && k !== "all" ? " · " : null}
              {k !== "all" ? (
                <Link href={href({ cat: "all" })} className="link" scroll={false}>
                  Show every category
                </Link>
              ) : null}
            </p>
          </div>
        ) : (
          <div className={s.days}>
            {days.map((d) => {
              const hi = d.rows.filter((h) => h.row.impact === "high").length;
              return (
                <section key={d.key} id={`d-${d.key}`} aria-label={d.label} className={s.day}>
                  <h3 className={s.dayHead}>
                    <span>{d.key === dayKey(now) ? `Today · ${d.label}` : d.label}</span>
                    <span className="tiny faint num">
                      {plural(d.rows.length, "event")}
                      {hi ? ` · ${hi} high` : ""}
                    </span>
                  </h3>
                  <ol className={s.list}>
                    {d.rows.map((h) => (
                      <Row key={h.row.id} h={h} now={now} lev={lev} />
                    ))}
                  </ol>
                </section>
              );
            })}
          </div>
        )}
        {later && days.length ? (
          <div className={s.more}>
            <Link href={href({ span: true })} className="btn btn-sm" scroll={false}>
              Show the rest of the 60 days · {plural(later, "more event")}
            </Link>
          </div>
        ) : all ? (
          <div className={s.more}>
            <Link href={href({ span: false })} className="btn btn-ghost btn-sm" scroll={false}>
              Back to the next two weeks
            </Link>
          </div>
        ) : null}
      </section>
      <p className="tiny faint">
        Sources on each event: the Fed, BLS, BEA, Treasury, central banks, company and Phoenix metadata, DefiLlama unlocks, EIA, league schedules. Crowd odds from Polymarket and
        Hyperliquid, with the leader&apos;s last day and week from Polymarket&apos;s price history. Past reactions: Binance spot, the hour after each release since January 2025.
        Liq odds are modeled: isolated, at the leverage chosen (or the market max when lower), worst side, through the release window. Times in ET.
      </p>
    </>
  );
}

function When({ r, now }: { r: CalendarRow; now: number }) {
  const phase = phaseOf(r, now);
  const at = new Date(r.at).toISOString();
  if (phase === "done") return <span className="tiny faint">Released</span>;
  if (phase === "live")
    return (
      <span className="tag" data-tone="danger">
        <span className="live-dot" aria-hidden="true" /> Live
      </span>
    );
  if (r.at - now < 7 * DAY) return <Countdown to={at} serverNow={now} className={`num ${s.cd}`} />;
  return <span className={`num ${s.cdFar}`}>in {Math.round((r.at - now) / DAY)}d</span>;
}

/** The next high-impact event in view, with the whole analysis open. */
function Featured({ h, lev, now }: { h: HubRow; lev: Lev; now: number }) {
  const r = h.row;
  const at = new Date(r.at).toISOString();
  return (
    <section className={`box ${s.feat}`} aria-labelledby="feat-h">
      <div className={s.featHead}>
        <div className={s.featTitle}>
          <span className={s.kick}>Next high impact</span>
          <div className={s.tags}>
            <span className="tag" data-tone="danger">
              <span className="imp" data-imp="high" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              High impact
            </span>
            <span className="tag">{CATEGORY_LABEL[r.category]}</span>
            {r.verified === "official" ? (
              <span className="tag" data-tone="accent">
                Official schedule
              </span>
            ) : null}
          </div>
          <h2 id="feat-h">
            <Link href={eventHref(r)}>{r.title}</Link>
          </h2>
          <p className={s.featWhen}>
            <span className="num">{fmtDayEt(at)}</span>
            <span className="num">{r.timeKnown ? fmtEt(at) : "time to be announced"}</span>
            {r.timeKnown ? <span className="num faint">{fmtIst(at)}</span> : null}
          </p>
        </div>
        <div className={s.featClock}>
          <span className={s.kick}>{phaseOf(r, now) === "live" ? "In the window" : "Starts in"}</span>
          <Countdown to={at} serverNow={now} className={`num ${s.bigClock}`} />
        </div>
      </div>
      <Meaning text={meaning({ crowd: h.crowd, cons: h.cons, hist: h.hist, perps: h.perps, lev })} />
      <div className={s.featGrid}>
        <div className={s.cell}>
          {h.crowd ? (
            <CrowdOutcomes c={h.crowd} trend />
          ) : (
            <>
              <span className={s.kick}>Crowd</span>
              <p className={s.none}>{noCrowdNote(h.row, now)}</p>
            </>
          )}
          {h.cons ? <Forecast cons={h.cons} /> : null}
        </div>
        <div className={s.cell}>
          <History h={h.hist} />
          {h.venue ? <Venue v={h.venue} now={now} /> : null}
        </div>
        <div className={s.cell}>
          <span className={s.kick}>
            Markets it moves · {h.marketsMoved} · {fmtUsdCompact(h.oiMoved)} OI
          </span>
          <PerpHead lev={lev} />
          <PerpRows perps={h.perps} lev={lev} />
        </div>
      </div>
      <div className={s.actions}>
        <Link href={eventHref(r)} className="btn btn-primary btn-sm">
          Open the event →
        </Link>
        <AskBrace about={about(r)} />
        <Link href="/alerts" className="btn btn-ghost btn-sm">
          Alert me before it
        </Link>
        <a href={r.source.url} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">
          {r.source.name} ↗
        </a>
      </div>
    </section>
  );
}

/** One event: a scannable summary line that opens into its analysis (no JavaScript: a disclosure). */
function Row({ h, now, lev }: { h: HubRow; now: number; lev: Lev }) {
  const r = h.row;
  const at = new Date(r.at).toISOString();
  const phase = phaseOf(r, now);
  const lead = h.perps[0];
  const worst = riskiest(h.perps, lev);
  const leadOdds = lead ? pickOdds(lead.ladder, lev) : null;
  const shown = worst ?? (lead && leadOdds ? { line: lead, odds: leadOdds } : null);
  return (
    <li className={s.item} data-phase={phase}>
      <LazyRow
        key={String(lev)}
        id={r.id}
        lev={String(lev)}
        className={s.row}
        href={eventHref(r)}
        title={r.title}
        summary={
          <summary>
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
                <span className={s.title}>{r.title}</span>
                <span className={`tag ${s.cat}`}>{CATEGORY_LABEL[r.category]}</span>
                {h.mine ? (
                  <span className="tag" data-tone={band(h.mine.odds) === "calm" ? "accent" : "danger"} title="Worst modeled liq odds among your positions through it">
                    Your book {fmtProb(h.mine.odds)}
                  </span>
                ) : null}
              </span>
              <span className={s.sub}>
                {h.crowd ? (
                  <span className={s.crowdLine}>
                    <span className="faint">{SOURCE_LABEL[h.crowd.source]}</span> <strong>{h.crowd.headline}</strong>
                    {h.crowd.change24h !== null ? <Delta d={h.crowd.change24h} /> : null}
                  </span>
                ) : null}
                {h.cons?.consensus ? (
                  <span>
                    Consensus <span className="num">{h.cons.consensus}</span>
                    {h.cons.prior ? (
                      <>
                        {" "}
                        · prior <span className="num">{h.cons.prior}</span>
                      </>
                    ) : null}
                  </span>
                ) : !h.crowd && r.note ? (
                  <span className={s.note}>{r.note}</span>
                ) : null}
              </span>
            </span>
            <span className={s.moves}>
              {h.perps.length ? (
                <span className={s.movesText}>
                  {h.perps.slice(0, 2).map((p, i) => (
                    <span key={p.symbol}>
                      {i ? " · " : null}
                      <b>{p.symbol}</b> <span className="num">±{fmtPct(p.move, 1)}</span>
                    </span>
                  ))}
                  {h.marketsMoved > Math.min(2, h.perps.length) ? <span className="faint"> +{h.marketsMoved - Math.min(2, h.perps.length)}</span> : null}
                </span>
              ) : (
                <span className="tiny faint">No Phoenix market</span>
              )}
            </span>
            <span className={s.liq}>
              {shown ? (
                <>
                  <span className="num" data-band-text={band(shown.odds.worst)}>
                    {fmtProb(shown.odds.worst)}
                  </span>
                  <span className="tiny faint">
                    {shown.line.symbol} {fmtLev(shown.odds.leverage)}
                  </span>
                </>
              ) : (
                <span className="tiny faint">—</span>
              )}
            </span>
            <span className={s.when}>
              <When r={r} now={now} />
            </span>
            <span className={s.chev} aria-hidden="true" />
          </summary>
        }
      />
    </li>
  );
}
