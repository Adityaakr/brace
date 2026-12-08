import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { CATEGORY_LABEL, type CalendarRow } from "@/lib/calendar";
import { SOURCE_LABEL } from "@/lib/crowd";
import { SignInButton } from "../../_components/auth/SignInButton";
import { AskBrace } from "../../_components/events/AskBrace";
import { Delta, Meaning } from "../../_components/events/parts";
import { RiskMatrix } from "../../_components/book/RiskMatrix";
import { OddsChart, SERIES_COLORS } from "../../_components/charts/OddsChart";
import { Countdown } from "../../_components/Countdown";
import { ModeledBadge } from "../../_components/Odds";
import { SourceBadge } from "../../_components/SourceBadge";
import { WorldOdds } from "../../_components/world/WorldOdds";
import { BraceBrief } from "../../_components/ai/BraceBrief";
import { WorldRoundsServer } from "../../_components/world/WorldRoundsServer";
import { WorldRoundsWait } from "../../_components/world/WorldRoundsWait";
import { world } from "@/lib/world/client";
import { MarketLogo } from "../../_components/markets/MarketLogo";
import { savedBookAddress } from "../../_lib/book";
import { getUpcoming } from "../../_lib/data";
import { bookThrough, eventHeadline, getEventPage, type EventPage, type ImpactLine } from "../../_lib/eventpage";
import type { HistoryRead } from "../../_lib/eventinsight";
import { band, cssPct, fmtDayEt, fmtEt, fmtIst, fmtLev, fmtMove, fmtPct, fmtPrice, fmtProb, fmtUsdCompact, plural } from "../../_lib/format";
import { moveFor } from "../../_lib/events";
import { alertHref, eventHref, hedgeHref, tradeHref } from "../../_lib/links";
import type { SlateEvent } from "../../_lib/model";
import { worldEventFor } from "@/lib/world/events";
import { roundAsset } from "@/lib/world/updown";
import { requestNow } from "../../_lib/time";
import { movesTabs, ReleaseMoves } from "../../_components/charts/ReleaseMoves";
import { backtestKindOf, KIND_NOUN } from "@/lib/backtest/moves";
import s from "./event.module.css";

export async function generateMetadata({ params }: PageProps<"/e/[event]">): Promise<Metadata> {
  const { event: slug } = await params;
  const h = await eventHeadline(slug);
  if (!h) return { title: "Event" };
  const at = new Date(h.at).toISOString();
  return {
    title: `${h.title}, ${fmtDayEt(at)}`,
    description: `${h.title} at ${fmtEt(at)}: what the crowd prices, how far it typically moves each Phoenix market, and the liq odds a leveraged position carries through it.`,
  };
}

export default function EventPage({ params }: PageProps<"/e/[event]">) {
  return (
    <div className="screen">
      <Suspense fallback={<div className="box" style={{ minHeight: 720 }} aria-busy="true" />}>
        <EventBody params={params} />
      </Suspense>
    </div>
  );
}

const WINDOW_AFTER = 60 * 60_000;

function phaseOf(row: CalendarRow, now: number): "upcoming" | "live" | "done" {
  if (now < row.at - 30 * 60_000) return "upcoming";
  if (now < (row.endAt ?? row.at) + WINDOW_AFTER) return "live";
  return "done";
}

async function EventBody({ params }: Pick<PageProps<"/e/[event]">, "params">) {
  const [{ event: slug }, now] = await Promise.all([params, requestNow()]);
  if (slug === "next") {
    const [next] = await getUpcoming(now);
    if (!next) notFound();
    redirect(`/e/${next.slug}`);
  }
  const page = await getEventPage(slug, now);
  if (!page) notFound();
  const { row } = page;
  const at = new Date(row.at).toISOString();
  const phase = phaseOf(row, now);
  // The asset whose World Up/Down rounds sit under the event's own market.
  const roundsAsset = row.moves.symbols.map(roundAsset).find((x) => x !== null) ?? "SOL";

  return (
    <>
      <nav className={s.crumbs} aria-label="Breadcrumb">
        <Link href="/events">Events</Link>
        <span aria-hidden="true">/</span>
        <Link href={`/events?cat=${row.category}`}>{CATEGORY_LABEL[row.category]}</Link>
      </nav>
      <header className={s.head}>
        <div className={s.headMain}>
          <div className={s.tags}>
            <span className="tag" data-tone={row.impact === "high" ? "danger" : row.impact === "medium" ? "watch" : undefined}>
              <span className="imp" data-imp={row.impact} aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              {row.impact === "high" ? "High impact" : row.impact === "medium" ? "Medium impact" : "Low impact"}
            </span>
            <span className="tag" data-cat={row.category}>{CATEGORY_LABEL[row.category]}</span>
            {row.verified === "official" ? <span className="tag" data-tone="accent">Official schedule</span> : null}
          </div>
          <h1 className={s.title}>{row.title}</h1>
          <p className={s.when}>
            <span className="num">{fmtDayEt(at)}</span>
            <span className="num">{row.timeKnown ? fmtEt(at) : "time to be announced"}</span>
            {row.timeKnown ? <span className="num faint">{fmtIst(at)}</span> : null}
            {page.slate?.also ? (
              <span className="faint">
                {page.slate.also.label} {fmtEt(page.slate.also.at)}
              </span>
            ) : null}
          </p>
          {row.consensus || row.prior ? (
            <dl className={s.cons}>
              {row.consensus ? (
                <div>
                  <dt>Consensus</dt>
                  <dd className="num">
                    {row.consensus}
                    {page.cons?.dir === "up" || page.cons?.dir === "down" ? (
                      <span className={s.dir} data-dir={page.cons.dir} title={`Above or below the prior print`}>
                        {" "}
                        {page.cons.dir === "up" ? "▲ above prior" : "▼ below prior"}
                      </span>
                    ) : null}
                  </dd>
                </div>
              ) : null}
              {row.prior ? (
                <div>
                  <dt>Prior</dt>
                  <dd className="num">{row.prior}</dd>
                </div>
              ) : null}
            </dl>
          ) : null}
          {row.note ? <p className={s.note}>{row.note}</p> : null}
          <Meaning text={page.meaning} />
        </div>
        <div className={s.clockBox}>
          {phase === "upcoming" ? (
            <>
              <span className="kicker">Starts in</span>
              <Countdown to={at} serverNow={now} className={`num ${s.clock}`} />
            </>
          ) : phase === "live" ? (
            <span className={s.live}>
              <span className="live-dot" aria-hidden="true" /> In the window now
            </span>
          ) : (
            <span className="kicker">Released {fmtDayEt(at)}</span>
          )}
          <div className={s.clockActions}>
            {page.receipt && page.slate ? (
              <Link href={`/r/${page.slate.slug}`} className="btn btn-primary btn-sm">
                Read the receipt
              </Link>
            ) : (
              <Link href={alertHref(row)} className="btn btn-sm">
                Alert me before it
              </Link>
            )}
            <a href={row.source.url} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">
              <SourceBadge source={row.source.name} /> ↗
            </a>
          </div>
          <AskBrace about={{ kind: "event", id: row.id, title: row.title, at: row.at }} label="Ask Brace AI about this event" />
        </div>
      </header>

      <div className={s.grid}>
        <div className={s.main}>
          {/* World is where Brace trades: its market on this event first, then its live rounds on the asset the release moves. */}
          {worldEventFor(row.id) ? (
            <Suspense fallback={<div className="box" style={{ minHeight: 220 }} aria-busy="true" />}>
              <WorldOdds eventId={row.id} />
            </Suspense>
          ) : null}
          <Suspense fallback={world().configured ? <WorldRoundsWait asset={roundsAsset} compact /> : null}>
            <WorldRoundsServer asset={roundsAsset} compact />
          </Suspense>
          {page.crowd ? <Crowd page={page} /> : null}
          <Impact page={page} />
          <PastReleases h={page.hist} />
          <PastWindows row={row} />
          {page.slate ? <Board page={page} /> : null}
          {page.slate ? <Outcomes e={page.slate} /> : null}
        </div>
        <aside className={s.rail} aria-label="Your book and the day">
          {/* Brace AI's read of this release against the visitor's book: the same slot on every event page. */}
          <BraceBrief subject={`event:${row.id}`} context={{ kind: "event", id: row.id }} label={row.title} prompt={`How does ${row.title} affect my positions?`} />
          <Suspense fallback={<div className="box" style={{ minHeight: 200 }} aria-busy="true" />}>
            <YourBook row={row} now={now} />
          </Suspense>
          <Glance page={page} />
          {page.sameDay.length ? (
            <section className="box" aria-labelledby="day-h">
              <div className="box-head">
                <h2 id="day-h">Same day</h2>
              </div>
              <ul className={s.dayList}>
                {page.sameDay.map((r) => (
                  <li key={r.id}>
                    <Link href={eventHref(r)} prefetch={false}>
                      <span className="imp" data-imp={r.impact} aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                      <span className={s.dayTitle}>{r.title}</span>
                      <span className="num tiny faint">{r.timeKnown ? fmtEt(new Date(r.at).toISOString()) : "all day"}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </aside>
      </div>
    </>
  );
}

function Crowd({ page }: { page: EventPage }) {
  const c = page.crowd;
  const outs = c ? [...c.outcomes].filter((o) => !o.settled).sort((a, b) => b.prob - a.prob).slice(0, 6) : [];
  const charted = page.series.filter((x) => x.points.length > 1);
  return (
    <section className="box" aria-labelledby="crowd-h">
      <div className="box-head">
        <h2 id="crowd-h">
          What the crowd prices <span className="tag" title="Read for odds only. Brace trades on World and Phoenix.">Odds data</span>
        </h2>
        {c ? (
          <span className={s.crowdMeta}>
            {page.crowdRead ? (
              <span className="tiny faint">
                {page.crowdRead.shape === "binary" ? page.crowdRead.lead.label : "Leader"}, 24 h <Delta d={page.crowdRead.change24h} />
              </span>
            ) : null}
            <a href={c.url} target="_blank" rel="noreferrer" className="small link">
              <SourceBadge source={c.source} label={SOURCE_LABEL[c.source]} /> ↗
            </a>
          </span>
        ) : null}
      </div>
      {c && outs.length ? (
        <div className={s.crowd}>
          <div>
            <p className={s.question}>{c.title}</p>
            <ul className={s.outs}>
              {outs.map((o) => {
                const i = charted.findIndex((x) => x.label === o.label);
                return (
                  <li key={o.ref || o.label}>
                    <span className={s.swatch} style={{ background: i >= 0 ? SERIES_COLORS[i] : "var(--surface-3)" }} />
                    <span className={s.outLabel}>{o.label}</span>
                    <span className={s.outBar} aria-hidden="true">
                      <span className="fill" style={{ width: `${Math.max(2, o.prob * 100)}%` }} />
                    </span>
                    <span className="num">{fmtProb(o.prob)}</span>
                  </li>
                );
              })}
            </ul>
            <p className="tiny faint">
              {c.volumeUsd ? `${fmtUsdCompact(c.volumeUsd)} traded · ` : ""}read-only quotes, shown beside the model (not an input to it), not something you buy here
            </p>
          </div>
          {charted.length ? (
            <div className={s.chart}>
              <p className="kicker">Last 7 days</p>
              <OddsChart series={page.series} />
            </div>
          ) : null}
        </div>
      ) : (
        <div className="empty">
          <strong>No prediction market prices this one.</strong>
          <p>Brace still models it: the move it typically causes and the liq odds it carries are below.</p>
        </div>
      )}
    </section>
  );
}

const LEVS = [5, 10, 20];

function Impact({ page }: { page: EventPage }) {
  const lines = page.impact.slice(0, 16);
  return (
    <section className="box" aria-labelledby="imp-h">
      <div className="box-head">
        <div>
          <h2 id="imp-h">How it moves Phoenix markets</h2>
          <p className="tiny faint">
            {plural(page.marketsMoved, "market")} · {fmtUsdCompact(page.oiMoved)} open interest. Typical move is the 1σ release jump; odds are isolated liq odds through the window,
            worst side.
          </p>
        </div>
      </div>
      {lines.length ? (
        <div className="tbl-wrap">
          <table className="tbl">
            <caption className="sr-only">Phoenix markets this event moves</caption>
            <thead>
              <tr>
                <th scope="col">Market</th>
                <th scope="col" className="r">
                  Price
                </th>
                <th scope="col" className="r">
                  Typical move
                </th>
                {LEVS.map((l) => (
                  <th key={l} scope="col" className="r">
                    {l}x
                  </th>
                ))}
                <th scope="col" className="r">
                  Max lev
                </th>
                <th scope="col" className="r" title="Highest leverage with under 1% liq odds through it">
                  Under 1% up to
                </th>
                <th scope="col" className="r">
                  Open interest
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <ImpactRow key={l.symbol} l={l} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty">
          <strong>No listed Phoenix market moves with this.</strong>
          <p>It is on the calendar for context; nothing on the venue is priced off it.</p>
        </div>
      )}
    </section>
  );
}

function ImpactRow({ l }: { l: ImpactLine }) {
  const at = (lev: number) => {
    if (lev > l.maxLeverage) return null;
    return [...l.odds].filter((o) => o.leverage <= lev).at(-1)?.p ?? null;
  };
  const max = l.odds.at(-1)?.p ?? null;
  return (
    <tr>
      <td>
        <Link href={tradeHref(l.symbol)} className="sym" prefetch={false}>
          <MarketLogo symbol={l.symbol} uri={l.logoUri} color={l.color} size={22} />
          <strong>{l.symbol}</strong>
          <span className="tiny faint">{l.name}</span>
        </Link>
      </td>
      <td className="r num">
        {l.mark !== null ? fmtPrice(l.mark) : "—"}
        {l.change24h !== null ? <span className={`tiny ${l.change24h >= 0 ? "up" : "down"}`}> {fmtMove(l.change24h, 1)}</span> : null}
      </td>
      <td className="r num">±{fmtPct(l.move, 1)}</td>
      {LEVS.map((lev) => {
        const p = at(lev);
        return (
          <td key={lev} className="r num" data-band-text={p !== null ? band(p) : undefined}>
            {p !== null ? fmtProb(p) : <span className="faint">—</span>}
          </td>
        );
      })}
      <td className="r num" data-band-text={max !== null ? band(max) : undefined}>
        {max !== null ? fmtProb(max) : "—"} <span className="tiny faint">{fmtLev(l.maxLeverage)}</span>
      </td>
      <td className="r num">{fmtLev(l.safe)}</td>
      <td className="r num">{fmtUsdCompact(l.oiUsd)}</td>
    </tr>
  );
}

/** How the same release moved BTC, ETH and SOL in the hour after it, every time since January 2025. */
function PastReleases({ h }: { h: HistoryRead | null }) {
  const pc = (x: number) => fmtPct(x, x < 0.01 ? 2 : 1);
  if (!h) {
    return (
      <section className="box" aria-labelledby="past-h">
        <div className="box-head">
          <h2 id="past-h">How it moved after past releases</h2>
        </div>
        <div className="empty">
          <strong>Not enough history for this one.</strong>
          <p>Brace has measured past reactions for CPI, jobs, PPI, PCE and Fed decisions only. The typical move above is the model&apos;s release jump.</p>
        </div>
      </section>
    );
  }
  const scale = Math.max(...h.assets.flatMap((a) => a.last.map((p) => p.swing)), 0.001);
  return (
    <section className="box" aria-labelledby="past-h">
      <div className="box-head">
        <div>
          <h2 id="past-h">How it moved after past releases</h2>
          <p className="tiny faint">
            The largest move either way in the hour after each of the last {h.assets[0]!.n} {h.noun}, against the same hour a week earlier. Binance spot, not Phoenix marks.
          </p>
        </div>
      </div>
      <div className="tbl-wrap">
        <table className="tbl">
          <caption className="sr-only">Hour after past {h.noun}</caption>
          <thead>
            <tr>
              <th scope="col">Asset</th>
              <th scope="col" className="r">
                Typical
              </th>
              <th scope="col" className="r">
                1 in 4 above
              </th>
              <th scope="col" className="r">
                Worst
              </th>
              <th scope="col" className="r">
                Quiet hour
              </th>
              <th scope="col" className="r">
                Last 8
              </th>
            </tr>
          </thead>
          <tbody>
            {h.assets.map((a) => (
              <tr key={a.asset}>
                <td>
                  <strong>{a.asset}</strong>
                </td>
                <td className="r num">{pc(a.median)}</td>
                <td className="r num">{pc(a.p75)}</td>
                <td className="r num">{pc(a.max)}</td>
                <td className="r num">
                  {pc(a.quietMedian)} <span className="tiny faint">{a.ratio.toFixed(1)}×</span>
                </td>
                <td className="r">
                  <span className={s.bars} role="img" aria-label={`Last ${a.last.length}: ${a.last.map((p) => `${p.up ? "+" : "−"}${pc(p.swing)}`).join(", ")}`}>
                    {a.last.map((p) => (
                      <i key={p.at} data-up={p.up ? "" : undefined} style={{ height: cssPct(Math.max(0.08, p.swing / scale)) }} title={`${fmtDayEt(p.at)}: ${p.up ? "closed up" : "closed down"}, ${pc(p.swing)} swing`} />
                    ))}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * Every past release of this type in the backtest, per market it moves: the
 * whole distribution of moves through the window, against the liquidation
 * level of each leverage, and the quotes against what happened.
 */
function PastWindows({ row }: { row: CalendarRow }) {
  const kind = backtestKindOf(row.kind);
  if (!kind) return null;
  // The markets it names, then the class leaders it moves (a macro print names classes, not symbols).
  const byClass: Record<string, string[]> = { crypto: ["BTC", "ETH", "SOL"], equities: ["SPY", "QQQ"], commodities: ["GOLD"] };
  const lead = ["BTC", "ETH", "SOL"];
  const symbols = [...new Set([...row.moves.symbols, ...row.moves.classes.flatMap((c) => byClass[c] ?? [])])].sort((a, b) => (lead.indexOf(a) + 1 || 9) - (lead.indexOf(b) + 1 || 9));
  const tabs = movesTabs(symbols, [kind]).slice(0, 4);
  if (!tabs.length) return null;
  return (
    <section className="box" aria-labelledby="windows-h">
      <div className="box-head">
        <div>
          <h2 id="windows-h">
            {KIND_NOUN[kind][0]!.toUpperCase() + KIND_NOUN[kind].slice(1)} since 2023, against the liquidation levels
          </h2>
          <p className="tiny faint">Backtest, not live results: the window from 30 minutes before to an hour after each release, and the liq odds the model quoted at its start.</p>
        </div>
      </div>
      <div className={s.windows}>
        <ReleaseMoves tabs={tabs} name="windows" label="Market" />
      </div>
    </section>
  );
}

function Board({ page }: { page: EventPage }) {
  const b = page.board;
  return (
    <section className="box" aria-labelledby="board-h">
      <div className="box-head">
        <div>
          <h2 id="board-h">Open interest riding into it</h2>
          <p className="tiny faint">
            {b
              ? `${b.source === "venue" ? "Every trader in Phoenix's index" : "Pre-release snapshot of every Phoenix book"}, ${fmtDayEt(new Date(b.at).toISOString())} ${fmtEt(new Date(b.at).toISOString())}`
              : "Every Phoenix trader's real positions."}
          </p>
        </div>
        <Link href="/board" className="small link">
          Liquidation board
        </Link>
      </div>
      {b ? (
        <div className="box-body">
          <div className={s.boardStats}>
            <div>
              <span className="kicker">At risk (≥{fmtPct(b.board.threshold, 0)} liq odds)</span>
              <strong className="num" data-band-text={b.board.atRiskUsd > 0 ? "danger" : "calm"}>
                {fmtUsdCompact(b.board.atRiskUsd)}
              </strong>
              <span className="tiny faint">
                {plural(b.board.atRiskPositions, "position")} · {plural(b.board.atRiskTraders, "trader")}
              </span>
            </div>
            <div>
              <span className="kicker">Open interest scanned</span>
              <strong className="num">{fmtUsdCompact(b.board.oiUsd)}</strong>
              <span className="tiny faint">
                {plural(b.board.positions, "position")} · {plural(b.board.traders, "trader")}
              </span>
            </div>
            <div>
              <span className="kicker">Expected liquidations</span>
              <strong className="num">{fmtUsdCompact(b.board.expectedLiqUsd)}</strong>
              <span className="tiny faint">vs {fmtUsdCompact(b.board.expectedLiqUsdQuiet)} on a quiet day</span>
            </div>
          </div>
          {page.venue?.top.length ? (
            <p className="small muted">
              Modeled liquidations sit mostly in{" "}
              {page.venue.top.map((t, i) => (
                <span key={t.symbol}>
                  {i ? ", " : ""}
                  <Link href={tradeHref(t.symbol)} className="link" prefetch={false}>
                    {t.symbol}
                  </Link>{" "}
                  <span className="num">{fmtUsdCompact(t.expectedLiqUsd)}</span>
                  {t.atRiskUsd > 0 ? <span className="num faint"> ({fmtUsdCompact(t.atRiskUsd)} at risk)</span> : null}
                </span>
              ))}
              .
            </p>
          ) : null}
          <div className={s.bandBar} role="img" aria-label="Open interest by liq-odds band">
            {b.board.bands.map((x) =>
              x.oiUsd > 0 ? <span key={x.lo} data-band={band(x.lo)} style={{ flexGrow: x.oiUsd }} title={`${fmtPct(x.lo, 0)}–${fmtPct(x.hi, 0)}: ${fmtUsdCompact(x.oiUsd)}`} /> : null,
            )}
          </div>
          {b.board.top.length ? (
            <div className="tbl-wrap">
              <table className="tbl">
                <caption className="sr-only">Riskiest positions into the release</caption>
                <thead>
                  <tr>
                    <th scope="col">Riskiest positions</th>
                    <th scope="col" className="r">
                      Notional
                    </th>
                    <th scope="col" className="r">
                      To liq
                    </th>
                    <th scope="col" className="r">
                      Liq odds
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {[...b.board.top]
                    .sort((x, y) => y.withEvent - x.withEvent)
                    .slice(0, 8)
                    .map((t, i) => (
                      <tr key={i}>
                        <td>
                          <strong>{t.symbol}</strong>{" "}
                          <span className="side" data-side={t.side}>
                            {t.side}
                          </span>{" "}
                          <span className="num faint">{fmtLev(t.leverage)}</span> <span className="num tiny faint">{t.wallet}</span>
                        </td>
                        <td className="r num">{fmtUsdCompact(t.notional)}</td>
                        <td className="r num">{fmtMove(t.side === "long" ? -t.distance : t.distance)}</td>
                        <td className="r num" data-band-text={band(t.withEvent)}>
                          {fmtProb(t.withEvent)} <span className="tiny faint">vs {fmtProb(t.quiet)}</span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="empty">
          <strong>{page.slate ? "The venue scan has not reached this event yet." : "Brace scans the venue for the US prints it scores."}</strong>
          <p>
            {page.slate
              ? "Phoenix's whole book is quoted through the next six US prints every 15 minutes; this one appears as it comes into range."
              : "For this event, the per-market odds above show what a position of each size carries through it."}
          </p>
        </div>
      )}
    </section>
  );
}

function Outcomes({ e }: { e: SlateEvent }) {
  const assets = Object.keys(e.jumpSd).filter((a) => (e.jumpSd[a] ?? 0) > 0);
  if (!e.outcomes.length) return null;
  return (
    <section className="box" aria-labelledby="out-h">
      <div className="box-head">
        <h2 id="out-h">Outcomes and modeled moves</h2>
        <ModeledBadge title="Moves are Brace's model. Market odds here are a fixed Polymarket read from Dec 3, 2026, not live: the live odds are above." />
      </div>
      <div className="tbl-wrap">
        <table className="tbl">
          <caption className="sr-only">Each outcome&apos;s odds and the modeled move it would cause</caption>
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
                <td>
                  {o.label}{" "}
                  <span className="tag" title={o.source === "polymarket" ? "Polymarket's odds as read on Dec 3, 2026; the live odds are above" : undefined}>
                    {o.source === "polymarket" ? (
                      <>
                        <SourceBadge source={o.source} /> Dec 3
                      </>
                    ) : (
                      "Model"
                    )}
                  </span>
                </td>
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
              <td className="faint">Release jump, 1σ</td>
              <td className="r faint">—</td>
              {assets.map((a) => (
                <td key={a} className="r num faint">
                  ±{fmtPct(e.jumpSd[a] ?? 0, 1)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Glance({ page }: { page: EventPage }) {
  const worst = [...page.impact].sort((a, b) => b.odds20 - a.odds20)[0];
  const biggest = [...page.impact].sort((a, b) => b.move - a.move)[0];
  return (
    <section className="box" aria-labelledby="glance-h">
      <div className="box-head">
        <h2 id="glance-h">At a glance</h2>
      </div>
      <dl className={s.glance}>
        <div>
          <dt>Markets it moves</dt>
          <dd className="num">{page.marketsMoved}</dd>
        </div>
        <div>
          <dt>Their open interest</dt>
          <dd className="num">{fmtUsdCompact(page.oiMoved)}</dd>
        </div>
        {biggest ? (
          <div>
            <dt>Biggest typical move</dt>
            <dd className="num">
              {biggest.symbol} ±{fmtPct(biggest.move, 1)}
            </dd>
          </div>
        ) : null}
        {worst ? (
          <div>
            <dt>Worst liq odds, 20x or max</dt>
            <dd className="num" data-band-text={band(worst.odds20)}>
              {worst.symbol} {fmtProb(worst.odds20)}
            </dd>
          </div>
        ) : null}
        <div>
          <dt>Source</dt>
          <dd>
            <a href={page.row.source.url} target="_blank" rel="noreferrer" className="link">
              <SourceBadge source={page.row.source.name} />
            </a>
          </dd>
        </div>
      </dl>
    </section>
  );
}

async function YourBook({ row, now }: { row: CalendarRow; now: number }) {
  const address = await savedBookAddress();
  if (!address) {
    return (
      <section className={`box ${s.cta}`} aria-labelledby="yb-h">
        <div className="box-body">
          <h2 id="yb-h">Your positions through it</h2>
          <p className="small muted">Sign in and Brace quotes every position you hold through this event, with Neutralize beside each one to cut or hedge it before the print.</p>
          <SignInButton label="Sign in to see your book" />
          <Link href={hedgeHref({ eventId: row.eventId ?? row.id })} className="small link" prefetch={false}>
            Or price a hedge through it, no wallet needed ›
          </Link>
        </div>
      </section>
    );
  }
  const book = await bookThrough(row, address);
  return (
    <section className="box" aria-labelledby="yb-h">
      <div className="box-head">
        <h2 id="yb-h">Your positions through it</h2>
        <span className="row" style={{ gap: 12 }}>
          <Link href={hedgeHref({ eventId: row.eventId ?? row.id })} className="small link" prefetch={false}>
            Hedge or neutralize
          </Link>
          <Link href="/portfolio?tab=risk" className="small link" prefetch={false}>
            Portfolio
          </Link>
        </span>
      </div>
      {!book ? (
        <div className="empty">
          <strong>Phoenix did not answer.</strong>
          <p>Your positions will show here on the next refresh.</p>
        </div>
      ) : book.positions.length ? (
        <RiskMatrix address={address} positions={book.positions} exposures={[book.exposure]} now={now} maxEvents={1} maxRows={8} caption={`Your positions through ${row.title}`} />
      ) : (
        <div className="empty">
          <strong>Nothing you hold moves with this.</strong>
          <p>{book.equity > 0 ? "Your open positions are in markets this event does not touch." : "Deposit and open a position to see its odds here."}</p>
        </div>
      )}
    </section>
  );
}
