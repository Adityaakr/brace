import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { SignInButton } from "../_components/auth/SignInButton";
import { RiskMatrix } from "../_components/book/RiskMatrix";
import { OddsChart, SERIES_COLORS } from "../_components/charts/OddsChart";
import { Spark } from "../_components/charts/Spark";
import { Countdown } from "../_components/Countdown";
import { HeroCarousel } from "../_components/home/HeroCarousel";
import { MovesPanel } from "../_components/home/MovesPanel";
import { MarketLogo } from "../_components/markets/MarketLogo";
import { LiveAccount, PositionCards } from "../_components/portfolio/client";
import { PredictionCard } from "../_components/predictions/PredictionCard";
import { SourceBadge } from "../_components/SourceBadge";
import { savedBookAddress } from "../_lib/book";
import { getWalletView } from "../_lib/data";
import { liveDataFor } from "../_lib/live";
import { CATEGORY_LABEL, byDay } from "@/lib/calendar";
import { SOURCE_LABEL } from "@/lib/crowd";
import { band, fmtDayEt, fmtEt, fmtLev, fmtMove, fmtPrice, fmtProb, fmtUsd, fmtUsdCompact, plural } from "../_lib/format";
import { getHome, type HeroEvent, type HomeData, type MoveLine } from "../_lib/home";
import { getPredictions, type PredCard } from "../_lib/predictions";
import { eventHref, tradeHref } from "../_lib/links";
import { sparks } from "../_lib/spark";
import { Ticker as Odometer } from "../_components/motion/Ticker";
import { HEADLINE } from "../_lib/headline";
import { requestNow } from "../_lib/time";
import s from "../_components/home/home.module.css";

export const metadata: Metadata = {
  title: "Home",
  description:
    `${HEADLINE} The crowd's odds, the typical move, the markets most at risk, and your liquidation odds through each print.`,
};

/*
 * Home, for leveraged traders, in the spirit of a prediction-market front
 * page (Polymarket) turned toward the perps a trader actually holds:
 *   1. The next high-impact events, each with the crowd's odds and history,
 *      and what it does to the markets it moves (typical move, liq odds at
 *      5x / 10x / 20x).
 *   2. Breaking moves and the markets most at risk into their next print.
 *   3. A live ticker of marks and crowd odds.
 *   4. Signed in: your book into every upcoming event, one tap to Neutralize.
 *   5. Markets to watch, then the next eight days of the calendar.
 * Everything is live: Phoenix, the calendar, Jupiter / Polymarket /
 * Hyperliquid odds. Nothing is sample data.
 */
export default function Home() {
  return (
    <div className="screen">
      <h1 className="sr-only">Brace Markets: {HEADLINE}</h1>
      <Suspense fallback={<HomeSkeleton />}>
        <HomeBody />
      </Suspense>
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className={s.top} aria-busy="true">
      <div className={`box ${s.heroBox}`} style={{ minHeight: 470 }} />
      <div className={s.side}>
        <div className="box" style={{ minHeight: 228 }} />
        <div className="box" style={{ minHeight: 228 }} />
      </div>
    </div>
  );
}

async function HomeBody() {
  const now = await requestNow();
  const home = await getHome(now);
  return (
    <>
      <div className={s.top}>
        <section className={`box ${s.heroBox}`} aria-label="Next high-impact events">
          {home.heroes.length ? (
            <HeroCarousel labels={home.heroes.map((h) => h.row.short)}>
              {home.heroes.map((h) => (
                <HeroSlide key={h.row.id} h={h} now={now} />
              ))}
            </HeroCarousel>
          ) : (
            <div className="empty">
              <strong>No high-impact event in the next three weeks.</strong>
              <p>The full calendar is one click away.</p>
              <Link href="/events" className="btn btn-sm">
                Open the calendar
              </Link>
            </div>
          )}
        </section>
        <div className={s.side}>
          <Movers home={home} />
          <AtRiskPanel home={home} />
        </div>
      </div>

      <Ticker home={home} />

      <Suspense fallback={<div className="box" style={{ minHeight: 160, marginTop: 16 }} />}>
        <YourBook now={now} />
      </Suspense>

      <Suspense fallback={<div style={{ minHeight: 420, marginTop: 28 }} />}>
        <CrowdPicks now={now} />
      </Suspense>

      <Suspense fallback={<div className={s.watchGrid} style={{ minHeight: 190 }} />}>
        <Watch home={home} now={now} />
      </Suspense>

      <CalendarStrip home={home} now={now} />
    </>
  );
}

/* ---------- Prediction markets ---------- */

/** Three questions the crowd prices this week, one per topic, soonest event first; the Predictions section has the rest. */
async function CrowdPicks({ now }: { now: number }) {
  const view = await getPredictions(now);
  if (!view) return null;
  const seen = new Set<string>();
  const picks: PredCard[] = [];
  const all = view.sections.flatMap((x) => x.cards).filter((c) => c.event && c.event.at > now - 30 * 60_000);
  all.sort((a, b) => a.event!.at - b.event!.at);
  for (const c of all) {
    if (seen.has(c.topic)) continue;
    seen.add(c.topic);
    picks.push(c);
    if (picks.length === 3) break;
  }
  if (!picks.length) return null;
  return (
    <section className={s.section} aria-labelledby="crowd-h">
      <div className={s.sectionHead}>
        <h2 id="crowd-h">What the prediction markets price this week</h2>
        <Link href="/predictions" className="link">
          All {view.totals.questions} questions
        </Link>
      </div>
      <div className={s.crowdGrid}>
        {picks.map((c) => (
          <PredictionCard key={c.id} c={c} now={now} />
        ))}
      </div>
    </section>
  );
}

/* ---------- Hero slide ---------- */

function HeroSlide({ h, now }: { h: HeroEvent; now: number }) {
  const at = new Date(h.row.at).toISOString();
  const c = h.crowd;
  const w = h.world;
  // World's own prices lead when World lists the question; the odds data venue's otherwise.
  const outs = w
    ? w.outcomes.map((o) => ({ label: o.label, prob: o.prob, ref: o.ticker }))
    : c
      ? [...c.outcomes].filter((o) => !o.settled).sort((a, b) => b.prob - a.prob).slice(0, 4)
      : [];
  const hasChart = h.series.some((x) => x.points.length > 1);
  const lead = h.moves[0];
  const rungs = lead ? ladderRungs(lead) : [];
  return (
    <article className={s.hero}>
      <header className={s.heroHead}>
        <div className={s.heroMeta}>
          <span className="tag" data-tone="danger">
            <span className="imp" data-imp="high" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            High impact
          </span>
          <span className="tag" data-cat={h.row.category}>{CATEGORY_LABEL[h.row.category]}</span>
          <span className="tiny faint">
            {fmtDayEt(at)} · {h.row.timeKnown ? fmtEt(at) : "time TBA"}
          </span>
        </div>
        <div className={s.heroTitleRow}>
          <h2 className={s.heroTitle}>
            <Link href={h.href}>{h.row.title}</Link>
          </h2>
          <div className={s.heroClock}>
            <span className="kicker">Starts in</span>
            <Countdown to={at} serverNow={now} className={`num ${s.clock}`} />
          </div>
        </div>
      </header>

      <div className={s.heroGrid} data-solo={!hasChart && !h.moves.length ? "" : undefined}>
        <div className={s.outcomes}>
          {(w || c) && outs.length ? (
            <>
              <p className="kicker">{w ? "On World" : "The crowd prices"}</p>
              <ul>
                {outs.map((o, i) => (
                  <li key={o.ref || o.label}>
                    <span className={s.swatch} style={{ background: i < 3 && h.series.some((x) => x.label === o.label && x.points.length > 1) ? SERIES_COLORS[i] : "var(--surface-3)" }} />
                    <span className={s.outLabel}>{o.label}</span>
                    <Odometer value={fmtProb(o.prob)} on="load" className={`num ${s.outProb}`} />
                  </li>
                ))}
              </ul>
              {w ? (
                <p className="tiny faint">
                  <SourceBadge source="world" label="World" />
                  {w.openInterestUsd > 0 ? ` · ${fmtUsdCompact(w.openInterestUsd)} open interest` : ""} ·{" "}
                  <Link href={`${h.href}#world`} className="link">
                    trade on World
                  </Link>
                  {c && !c.stale ? (
                    <>
                      {" "}
                      · also priced on <SourceBadge source={c.source} label={SOURCE_LABEL[c.source]} /> {c.headline}
                      {hasChart ? "; the chart is its history" : ""}
                    </>
                  ) : null}
                </p>
              ) : c ? (
                <p className="tiny faint">
                  <SourceBadge source={c.source} label={SOURCE_LABEL[c.source]} />
                  {c.volumeUsd ? ` · ${fmtUsdCompact(c.volumeUsd)} traded` : ""} ·{" "}
                  <a href={c.url} target="_blank" rel="noreferrer" className="link">
                    open market
                  </a>
                </p>
              ) : null}
            </>
          ) : rungs.length ? (
            <>
              {/* No crowd price: the same list, from Brace's model: the lead market's liq odds at each leverage. */}
              <p className="kicker">{lead!.symbol} liq odds through it</p>
              <ul>
                {rungs.map(([lev, p]) => (
                  <li key={lev} data-band-text={band(p)}>
                    <span className={s.swatch} style={{ background: "currentColor" }} />
                    <span className={s.outLabel}>At {fmtLev(lev)}</span>
                    <Odometer value={fmtProb(p)} on="load" className={`num ${s.outProb}`} />
                  </li>
                ))}
              </ul>
              <p className="tiny faint">
                {h.row.note ? `${h.row.note} ` : ""}No prediction market prices this one yet: these are Brace&apos;s modeled odds, isolated, worst side.
              </p>
            </>
          ) : (
            <>
              <p className="kicker">What it is</p>
              <p className={s.note}>{h.row.note ?? `${h.row.title}, from ${h.row.source.name}.`}</p>
              <p className="tiny faint">No prediction market prices this one yet.</p>
            </>
          )}
        </div>
        {hasChart ? (
          <div className={s.chart}>
            <OddsChart series={h.series} />
          </div>
        ) : h.moves.length ? (
          <div className={s.chart}>
            <MoveBars h={h} />
          </div>
        ) : null}
      </div>

      <MovesPanel id={h.row.id} moves={h.moves} marketsMoved={h.marketsMoved} oiMoved={h.oiMoved} href={h.href} />
    </article>
  );
}

/** One rung per leverage, worst side: the ladder repeats the market's max when it is one of the standard steps. */
function ladderRungs(m: MoveLine): [number, number][] {
  return [...new Map(m.ladder.map((o) => [o.leverage, Math.max(o.long, o.short)])).entries()];
}

/**
 * Without crowd history: the typical move per market as bars, then the lead
 * market's liq odds through the release at each leverage, long and short.
 * The ladder is drawn to the height the slide has, as the odds chart is on a
 * slide with history.
 */
function MoveBars({ h }: { h: HeroEvent }) {
  const max = Math.max(0.0001, ...h.moves.map((m) => m.move));
  const lead = h.moves[0];
  const rungs = lead ? [...new Map(lead.ladder.map((o) => [o.leverage, o])).values()] : [];
  const top = Math.max(0.0001, ...rungs.flatMap((o) => [o.long, o.short]));
  return (
    <div className={s.bars}>
      <p className="kicker">Typical release move (1σ)</p>
      {h.moves.map((m) => (
        <div key={m.symbol} className={s.barRow}>
          <span>{m.symbol}</span>
          <span className={s.barTrack}>
            <span className="fill" style={{ width: `${Math.round((m.move / max) * 100)}%` }} />
          </span>
          <span className="num">±{(m.move * 100).toFixed(2)}%</span>
        </div>
      ))}
      {lead && rungs.length ? (
        <div className={s.ladder}>
          <p className="kicker">{lead.symbol} long and short, by leverage</p>
          <ol className={s.rungs}>
            {rungs.map((o) => (
              <li key={o.leverage}>
                <span className={s.rungPair}>
                  {(["long", "short"] as const).map((side) => (
                    <span key={side} className={s.rung} data-band={band(o[side])}>
                      <span className="num">{fmtProb(o[side])}</span>
                      <span className={s.rungBar} aria-hidden="true">
                        <i className="fill-y" style={{ height: `${Math.max(5, Math.round((o[side] / top) * 100))}%` }} />
                      </span>
                      <span className={s.rungSide}>{side === "long" ? "Long" : "Short"}</span>
                    </span>
                  ))}
                </span>
                <span className="num">{fmtLev(o.leverage)}</span>
              </li>
            ))}
          </ol>
          {lead.safe ? <p className="tiny faint">Under 1% liq odds up to {fmtLev(lead.safe)}.</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/* ---------- Right rail ---------- */

function Movers({ home }: { home: HomeData }) {
  return (
    <section className="box">
      <div className="box-head">
        <h2>Breaking moves</h2>
        <Link href="/markets?sort=change">All markets ›</Link>
      </div>
      <ol className={s.list}>
        {home.movers.map((m, i) => (
          <li key={m.symbol}>
            <Link href={tradeHref(m.symbol)} className={s.listRow} prefetch={false}>
              <span className="num faint">{i + 1}</span>
              <MarketLogo symbol={m.symbol} uri={m.logoUri} color={m.color} size={22} />
              <span className={s.listMain}>
                <strong>{m.symbol}</strong>
                <span>{fmtUsdCompact(m.volume24hUsd)} vol</span>
              </span>
              <span className={s.listRight}>
                <span className="num">{m.mark !== null ? fmtPrice(m.mark) : "—"}</span>
                <span className={`num tiny ${m.change24h! >= 0 ? "up" : "down"}`}>{fmtMove(m.change24h!)}</span>
              </span>
            </Link>
          </li>
        ))}
        {!home.movers.length ? <li className="empty">Phoenix stats are not answering right now.</li> : null}
      </ol>
    </section>
  );
}

function AtRiskPanel({ home }: { home: HomeData }) {
  return (
    <section className="box">
      <div className="box-head">
        <h2>Most at risk into the next print</h2>
        <Link href="/board">Board ›</Link>
      </div>
      <ol className={s.list}>
        {home.atRisk.map((r, i) => (
          <li key={r.row.symbol}>
            <Link href={tradeHref(r.row.symbol)} className={s.listRow} prefetch={false} title={`A 20x position has ${fmtProb(r.odds20)} liq odds through ${r.event.title}`}>
              <span className="num faint">{i + 1}</span>
              <MarketLogo symbol={r.row.symbol} uri={r.row.logoUri} color={r.row.color} size={22} />
              <span className={s.listMain}>
                <strong>{r.row.symbol}</strong>
                <span>
                  {r.event.title} · {fmtUsdCompact(r.row.oiUsd)} OI
                </span>
              </span>
              <span className={s.listRight}>
                <span className="num" data-band-text={band(r.odds20)}>
                  {fmtProb(r.odds20)}
                </span>
                <span className="num tiny faint">at 20x · under 1% up to {fmtLev(r.safe)}</span>
              </span>
            </Link>
          </li>
        ))}
        {!home.atRisk.length ? <li className="empty">No market has a scheduled release ahead.</li> : null}
      </ol>
      <p className="box-foot">Ranked by liq odds at 20x × open interest, through each market&apos;s next release. Modeled.</p>
    </section>
  );
}

/* ---------- Ticker ---------- */

function Ticker({ home }: { home: HomeData }) {
  const marks = [...home.markets].sort((a, b) => b.volume24hUsd - a.volume24hUsd).slice(0, 18);
  if (!marks.length && !home.crowdTicker.length) return null;
  const items = (
    <>
      {marks.map((m) => (
        <Link key={`m-${m.symbol}`} href={tradeHref(m.symbol)} className={s.tick} prefetch={false} tabIndex={-1}>
          <strong>{m.symbol}</strong>
          <span className="num">{m.mark !== null ? fmtPrice(m.mark) : "—"}</span>
          {m.change24h !== null ? <span className={`num ${m.change24h >= 0 ? "up" : "down"}`}>{fmtMove(m.change24h)}</span> : null}
        </Link>
      ))}
      {home.crowdTicker.map((c) => (
        <a key={`c-${c.key}`} href={c.url} target="_blank" rel="noreferrer" className={s.tick} tabIndex={-1}>
          <strong>{c.title}</strong>
          <span className="num">{c.stale ? "Source unavailable" : c.headline}</span>
          <SourceBadge source={c.source} label={c.label} className="faint" />
        </a>
      ))}
    </>
  );
  return (
    <section className={`ticker ${s.ticker}`} aria-label="Live marks and crowd odds" style={{ "--ticker-s": `${Math.max(40, (marks.length + home.crowdTicker.length) * 4)}s` } as React.CSSProperties}>
      <span className={s.tickerLabel}>
        <span className="live-dot" aria-hidden="true" /> Live
      </span>
      <div className="ticker-track">{items}</div>
      <div className="ticker-track" aria-hidden="true">
        {items}
      </div>
    </section>
  );
}

/* ---------- Your book ---------- */

async function YourBook({ now }: { now: number }) {
  const address = await savedBookAddress();
  if (!address) {
    return (
      <section className={`box ${s.cta}`}>
        <div>
          <p className="kicker">Your book into the next events</p>
          <h2 className={s.ctaTitle}>See every position against every event, before it prints.</h2>
          <p className={s.ctaText}>
            Sign in with email, Google, X or a Solana wallet. Brace creates a Solana wallet for you if you don&apos;t have one, reads your Phoenix
            positions, and prices each one through every scheduled release. You sign every trade yourself.
          </p>
        </div>
        <div className={s.ctaActions}>
          <SignInButton size="lg" />
          <Link href="/markets" className="btn btn-lg">
            Browse markets
          </Link>
        </div>
      </section>
    );
  }
  const [res, live] = await Promise.all([getWalletView(address, now), liveDataFor(address, now)]);
  if (!res.ok && res.error.kind === "not-found") {
    return (
      <section className={`box ${s.cta}`}>
        <div>
          <p className="kicker">Your book into the next events</p>
          <h2 className={s.ctaTitle}>No Phoenix positions yet.</h2>
          <p className={s.ctaText}>Deposit USDC and open a position: Brace will price it through every upcoming event here.</p>
        </div>
        <div className={s.ctaActions}>
          <Link href="/portfolio?action=deposit" className="btn btn-primary btn-lg">
            Deposit
          </Link>
          <Link href={tradeHref("SOL")} className="btn btn-lg">
            Trade SOL
          </Link>
        </div>
      </section>
    );
  }
  const wallet = res.ok ? res.data.wallet : null;
  return (
    <section className="box" style={{ marginTop: 16 }} aria-label="Your book">
      <div className="box-head">
        <div>
          <h2>Your book into the next events</h2>
          <p className="tiny faint">
            {wallet ? `${fmtUsd(wallet.equity)} equity · ${plural(wallet.positions.length, "position")} · ` : ""}liq odds through each release vs a quiet day
          </p>
        </div>
        <Link href="/portfolio">Portfolio ›</Link>
      </div>
      <div className="box-body">
        <LiveAccount data={live} readOnly={false}>
          <PositionCards compact limit={3} emptyHint="Open one and it shows up here, priced through every upcoming event." />
        </LiveAccount>
        {wallet && wallet.positions.length ? (
          <div style={{ marginTop: 16 }}>
            <RiskMatrix address={wallet.address} positions={wallet.positions} exposures={res.ok ? res.data.exposures : []} now={now} maxEvents={8} caption="Your positions through every upcoming event" />
          </div>
        ) : null}
      </div>
    </section>
  );
}

/* ---------- Markets to watch ---------- */

async function Watch({ home, now }: { home: HomeData; now: number }) {
  if (!home.watch.length) return null;
  const sp = await sparks(home.watch.map((m) => m.symbol));
  return (
    <section className={s.section}>
      <div className={s.sectionHead}>
        <h2>Markets to watch</h2>
        <Link href="/markets" className="link">
          All {home.markets.length} markets
        </Link>
      </div>
      <div className={s.watchGrid}>
        {home.watch.map((m) => {
          const ev = m.nextEvent;
          const risk = m.eventRisk;
          return (
            <Link key={m.symbol} href={tradeHref(m.symbol)} className={`box ${s.watch}`} prefetch={false}>
              <span className={s.watchTop}>
                <MarketLogo symbol={m.symbol} uri={m.logoUri} color={m.color} size={28} />
                <span className={s.listMain}>
                  <strong>{m.symbol}</strong>
                  <span>{m.name}</span>
                </span>
                <span className={s.listRight}>
                  <span className="num">{m.mark !== null ? fmtPrice(m.mark) : "—"}</span>
                  {m.change24h !== null ? <span className={`num tiny ${m.change24h >= 0 ? "up" : "down"}`}>{fmtMove(m.change24h)}</span> : null}
                </span>
              </span>
              <Spark points={sp[m.symbol] ?? []} width={260} height={44} className={s.watchSpark} />
              <span className={s.watchFoot}>
                {ev ? (
                  <>
                    <span className="tiny">
                      <span className="faint">Next:</span> {ev.title}
                    </span>
                    <Countdown to={new Date(ev.releaseAt).toISOString()} serverNow={now} className="num tiny faint" />
                  </>
                ) : (
                  <span className="tiny faint">No scheduled release in 30 days</span>
                )}
              </span>
              {risk ? (
                <span className={s.watchRisk}>
                  <span className="tiny faint">Under 1% up to</span>
                  <span className="num tiny">
                    {fmtLev(risk.safeLeverage.long)} long · {fmtLev(risk.safeLeverage.short)} short
                  </span>
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>
    </section>
  );
}

/* ---------- Calendar strip ---------- */

function CalendarStrip({ home, now }: { home: HomeData; now: number }) {
  const days = byDay(home.calendar).slice(0, 8);
  if (!days.length) return null;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return (
    <section className={s.section}>
      <div className={s.sectionHead}>
        <h2>The week ahead</h2>
        <Link href="/events" className="link">
          Full calendar
        </Link>
      </div>
      <div className={s.strip}>
        {days.map((d) => (
          <div key={d.day} className={s.day} data-today={d.day === today ? "" : undefined}>
            <p className={s.dayHead}>
              <strong>{d.day === today ? "Today" : fmtDayEt(`${d.day}T17:00:00Z`)}</strong>
              <span className="tiny faint">{plural(d.rows.length, "event")}</span>
            </p>
            <ul>
              {d.rows.slice(0, 6).map((r) => {
                const iso = new Date(r.at).toISOString();
                return (
                  <li key={r.id}>
                    <Link href={eventHref(r)} className={s.dayRow} prefetch={false}>
                      <span className="imp" data-imp={r.impact} aria-label={`${r.impact} impact`}>
                        <i />
                        <i />
                        <i />
                      </span>
                      <span className={s.dayTitle}>{r.short}</span>
                      <span className="num tiny faint">{r.timeKnown ? fmtEt(iso).replace(" ET", "") : "—"}</span>
                    </Link>
                  </li>
                );
              })}
              {d.rows.length > 6 ? (
                <li>
                  <Link href="/events" className="tiny faint">
                    +{d.rows.length - 6} more
                  </Link>
                </li>
              ) : null}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
