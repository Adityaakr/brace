/**
 * The landing's sections: the homepage renders all of them in order, and
 * How it works, Proof and About reuse them as pages of their own. Server
 * components; each reads live data.
 */
import Image from "next/image";
import Link from "next/link";
import { cache, Suspense } from "react";
import { BraceMark, Wordmark } from "../Brand";
import { Spark } from "../charts/Spark";
import { Countdown } from "../Countdown";
import { BRANDS, type Brand } from "../../_lib/brands";
import { REPO } from "../../_lib/changelog";
import { BuiltOn } from "./BuiltOn";
import { Changelog } from "./Changelog";
import { REFERENCES, type Reference } from "./references";
import { Icon, type IconName } from "../Icon";
import { chartMarks, HeroChart } from "./HeroChart";
import { LeverageExplainer } from "./LeverageExplainer";
import { LocalTime } from "./LocalTime";
import { MarketLogo } from "../markets/MarketLogo";
import { Ticker } from "../motion/Ticker";
import { SourceBadge, SourceList } from "../SourceBadge";
import { aiEnabled } from "@/lib/ai/config";
import { AskAbout } from "../ai/AskBrace";
import { CATEGORY_LABEL } from "@/lib/calendar";
import { SOURCE_LABEL } from "@/lib/crowd";
import { getCalendar, getCalibration, getCommitment, getReceipt, getSlate, getUpcoming, getVenueScan, storedVenueScan } from "../../_lib/data";
import { BACKTEST as MODEL_BACKTEST } from "@/lib/backtest/dataset";
import { usageWeek } from "@/lib/stats/usage";
import { getMarketDetail, type MarketRow } from "../../_lib/catalog";
import { BAND_LABEL, band, fmtAgo, fmtDateNumEt, fmtDayEt, fmtDowEt, fmtEt, fmtMove, fmtMultiple, fmtPrice, fmtProb, fmtUsdCompact, plural } from "../../_lib/format";
import { pickOdds } from "../../_lib/eventinsight";
import type { HeroEvent } from "../../_lib/home";
import { BACKTEST, pooled } from "../../_lib/backtest";
import { getLanding, rungAt, venueNow, type Ladder, type LandingData } from "../../_lib/landing";
import { eventHref, tradeHref } from "../../_lib/links";
import { sparks } from "../../_lib/spark";
import { HEADLINE, HERO_HEADLINE, SUBLINE } from "../../_lib/headline";
import { requestNow } from "../../_lib/time";
import { EVENT_TYPES, movesSummary, weekDays } from "../../_lib/week";
import s from "./landing.module.css";



/* ---------- Section head: tag, title, subtitle, centred ---------- */

export function Head({ id, tag, title, sub }: { id: string; tag?: string; title: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className={`${s.head} reveal`}>
      {tag ? (
        <span className="eyebrow" data-center="">
          {tag}
        </span>
      ) : null}
      <h2 id={id} className={s.h2}>
        {title}
      </h2>
      {sub ? <p className={s.sub}>{sub}</p> : null}
    </div>
  );
}

/**
 * Where each sourced figure on the page comes from, linked inline beside it.
 * The full record, with what was read and when, is in docs/PROOF-REFERENCES.md.
 */
const SOURCES = {
  cpiLongs: [
    { href: "https://en.coinotag.com/hot-october-cpi-crypto-long-liquidations", text: "Coinotag" },
    { href: "https://cryptobriefing.com/crypto-longs-liquidated-october-cpi/", text: "Crypto Briefing" },
  ],
  cpiFutures: [{ href: "https://www.tradingkey.com/news/cryptocurrencies/262299470-fxstr", text: "FXStreet, citing Coinglass" }],
  hyperliquid: [
    { href: "https://drops.dagstuhl.de/entities/document/10.4230/LIPIcs.AFT.2026.36", text: "Jia, Moallemi, Wang and Zeng" },
    { href: "https://ssrn.com/abstract=7270041", text: "SSRN" },
  ],
  liq2025: [
    { href: "https://forklog.com/en/forced-liquidations-in-2025-surpass-150-billion/", text: "CoinGlass 2025 report" },
    { href: "https://bitcoinist.com/crypto-liquidations-150-billion-2025-coinglass/", text: "Bitcoinist" },
  ],
  pmVolume: [{ href: "https://defirate.com/prediction-markets/volume/snapshot/latest/", text: "DeFi Rate" }],
  blsTimes: [{ href: "https://www.bls.gov/schedule/2026/12_sched_list.htm", text: "BLS schedule" }],
  margin: [{ href: "https://docs.phoenix.trade/phoenix/margin-and-risk/margin-math", text: "Phoenix margin docs" }],
} satisfies Record<string, { href: string; text: string }[]>;
type SourceKey = keyof typeof SOURCES;

/** A figure's sources, as small links beside it: "(Coinotag, Crypto Briefing)". */
export function Src({ k }: { k: SourceKey }) {
  const list = SOURCES[k];
  return (
    <span className={s.sourceSet}>
      (
      {list.map((x, i) => (
        <span key={x.href}>
          {i ? ", " : null}
          <a href={x.href} className={s.source} target="_blank" rel="noopener noreferrer">
            <SourceBadge source={x.text} />
          </a>
        </span>
      ))}
      )
    </span>
  );
}

const iso = (t: number) => new Date(t).toISOString();
const pctMove = (d: number) => `${(d * 100).toFixed(1)}%`;

/* ---------- Hero ---------- */

export function Hero() {
  return (
    <section className={s.hero} aria-labelledby="hero-h">
      <div className={s.heroLights} aria-hidden="true">
        <span className={s.lightL} />
        <span className={s.lightR} />
        <span className={s.heroGrid} />
      </div>
      <div className={`page ${s.heroInner}`}>
        <Suspense fallback={<HeroTag />}>
          <NextEventTag />
        </Suspense>
        <h1 id="hero-h" className={s.h1}>
          <span className="sr-only">Brace Markets: </span>
          {/* Line 1, then "~~Survive~~ Hedge" and "all the news.", which wrap as two pieces where the
              row is too narrow for both. Inline pieces, not blocks, so the h1 stays one text paint (the
              page's LCP). The struck word is visual only: readers hear the HEADLINE. */}
          <span className={s.h1Grad}>{HERO_HEADLINE.first}</span> <br />
          <span className={s.h1Piece}>
            <span className={`${s.h1Struck} strike`} aria-hidden="true">
              {HERO_HEADLINE.struck}
            </span>{" "}
            <span className={`${s.h1Word} strike-in`}>{HERO_HEADLINE.word}</span>
          </span>{" "}
          <span className={`${s.h1Piece} ${s.h1Grad}`}>{HERO_HEADLINE.rest}</span>
        </h1>
        <p className={s.heroSub}>{SUBLINE}</p>
        <Suspense fallback={<p className={s.heroLive} aria-hidden="true" />}>
          <HeroLive />
        </Suspense>
        <div className={`${s.ctas} enter e4`}>
          <Link href="/trade/SOL" className="btn btn-primary btn-lg sheen">
            Start trading <Icon name="arrow" size={17} className="arrow" />
          </Link>
          <Link href="/markets" className="btn btn-lg">
            Explore the markets <Icon name="arrow" size={17} className="arrow" />
          </Link>
        </div>
        <BuiltOn />
      </div>
      <div className={`page ${s.dashWrap} enter e6`}>
        <div className={s.dashGlow} aria-hidden="true">
          <span className={s.dashGlowL} />
          <span className={s.dashGlowR} />
        </div>
        <Dashboard />
      </div>
    </section>
  );
}

function HeroTag({ children, count }: { children?: React.ReactNode; count?: number }) {
  return (
    <span className={`${s.tag} enter`}>
      <span className={s.tagChip}>
        <span className="live-dot" aria-hidden="true" /> Live
      </span>
      <span className={s.tagText}>{children ?? "Phoenix perps · World markets · Solana"}</span>
      {count ? <span className={`num ${s.tagCount}`}>· {count} events in the next 8 days</span> : null}
    </span>
  );
}

/** Top bar: Live · [Next event] in [countdown] · [n] events in the next 8 days. */
async function NextEventTag() {
  const now = await requestNow();
  const { home } = await getLanding(now);
  const h = home.heroes[0];
  if (!h) return <HeroTag count={home.calendar.length || undefined} />;
  return (
    <Link href={h.href} className={s.tagLink}>
      <HeroTag count={home.calendar.length || undefined}>
        {h.row.title} in <Countdown to={iso(h.row.at)} serverNow={now} />
      </HeroTag>
    </Link>
  );
}

/** Next: [event] in [countdown]. A SOL long at 20x has [x] liq odds through it, against [y] on a quiet afternoon. */
async function HeroLive() {
  const now = await requestNow();
  const { home, ladder: L } = await getLanding(now);
  const h = home.heroes[0];
  if (!h) return <p className={s.heroLive} aria-hidden="true" />;
  const r = L ? rungAt(L, 20) : null;
  return (
    <p className={`${s.heroLive} enter e3`}>
      <span>
        Next: <Link href={h.href}>{h.row.title}</Link> in <Countdown to={iso(h.row.at)} serverNow={now} className="num" />.
      </span>{" "}
      {L && r ? (
        <span>
          A {L.symbol} long at {r.leverage}x has{" "}
          <strong className="num" data-band-text={band(r.long.event)}>
            <Ticker value={fmtProb(r.long.event)} on="load" />
          </strong>{" "}
          liq odds through it, against{" "}
          <strong className="num">
            <Ticker value={fmtProb(r.long.quiet)} on="load" />
          </strong>{" "}
          on a quiet afternoon.
        </span>
      ) : null}
    </p>
  );
}

/** The template's dashboard, as Brace: live tiles, SOL's chart with events marked, the next events and the markets they put at risk. */
function Dashboard() {
  return (
    <div className={s.dash} aria-label="Live dashboard">
      <div className={s.dashMain}>
        <Suspense fallback={<div className={s.tiles} style={{ minHeight: 88 }} />}>
          <Tiles />
        </Suspense>
        <div className={s.chartCard}>
          <Suspense fallback={<div style={{ minHeight: 300 }} />}>
            <ChartCard />
          </Suspense>
        </div>
      </div>
      <div className={s.dashSide}>
        <Suspense fallback={<div style={{ minHeight: 420 }} />}>
          <DashSide />
        </Suspense>
      </div>
    </div>
  );
}

async function Tiles() {
  const now = await requestNow();
  const { home } = await getLanding(now);
  const pick = ["SOL", "BTC", "ETH"].map((sym) => home.markets.find((r) => r.symbol === sym)).filter((r): r is MarketRow => !!r);
  const oi = home.markets.reduce((a, r) => a + r.oiUsd, 0);
  return (
    <div className={s.tiles}>
      {pick.map((r) => (
        <Link key={r.symbol} href={tradeHref(r.symbol)} className={s.tile}>
          <span className={s.tileIcon}>
            <MarketLogo symbol={r.symbol} uri={r.logoUri} color={r.color} size={28} />
          </span>
          <span className={s.tileText}>
            <span className={`num ${s.tileValue}`}>{r.mark !== null ? <Ticker value={fmtPrice(r.mark)} on="load" /> : "—"}</span>
            <span className={s.tileLabel}>
              {r.symbol}
              {r.change24h !== null ? <span className={`num ${r.change24h >= 0 ? "up" : "down"}`}> {fmtMove(r.change24h, 2)}</span> : null}
            </span>
          </span>
        </Link>
      ))}
      <Link href="/markets" className={`${s.tile} ${s.tileTotal}`}>
        <span className={s.tileLabel}>Open interest</span>
        <span className={`num ${s.tileValue}`}>
          <Ticker value={fmtUsdCompact(oi)} on="load" />
        </span>
        <span className={s.tileLabel}>{home.markets.length} markets</span>
      </Link>
    </div>
  );
}

async function ChartCard() {
  const now = await requestNow();
  const d = await getMarketDetail("SOL", now);
  // The chart's dotted lines, named: each release it marks with the move it made, then the next one due.
  const marks = d?.bars ? chartMarks(d.bars, d.events).filter((e) => e.move !== null).slice(-4) : [];
  const due = d?.events.find((e) => e.at > now);
  return (
    <>
      <div className={s.chartHead}>
        <div className={s.chartTitle}>
          <span className={s.chartLabel}>SOL-PERP · hourly mark, events marked</span>
          <span className={`num ${s.chartPrice}`}>{d?.row.mark != null ? fmtPrice(d.row.mark) : "—"}</span>
        </div>
        <Link href="/trade/SOL" className="btn btn-sm">
          Trade SOL
        </Link>
      </div>
      {d?.bars ? <HeroChart bars={d.bars} events={d.events} /> : <p className="small faint">Phoenix chart data did not answer just now.</p>}
      {marks.length || due ? (
        <div className={s.chartKey}>
          {marks.length ? (
            <ul aria-label="Releases marked on the chart, with SOL's largest move in the hour after">
              {marks.map((e) => (
                <li key={e.id}>
                  <span>{e.label}</span>
                  <span className={`num ${e.move! >= 0 ? "up" : "down"}`}>{fmtMove(e.move!, 1)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {due ? (
            <span className={s.chartDue}>
              Next <b>{due.label}</b> <span className="num">{fmtDayEt(iso(due.at))}</span>
            </span>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

async function DashSide() {
  const now = await requestNow();
  const { home } = await getLanding(now);
  const next = home.calendar.filter((r) => r.at > now - 30 * 60_000).slice(0, 4);
  return (
    <>
      <div className={s.history}>
        <span className={s.historyHead}>
          Next events <Icon name="arrow" size={18} />
        </span>
        <ul className={s.historyList}>
          {next.map((r) => (
            <li key={r.id}>
              <Link href={eventHref(r)} className={s.historyRow}>
                <span className={s.historyIcon} data-kind={r.kind}>
                  <Icon name={r.kind === "earnings" ? "markets" : r.category === "rates" ? "target" : "calendar"} size={16} />
                </span>
                <span className={s.historyText}>
                  <span className={s.historyTitle}>{r.short}</span>
                  <span className="num tiny faint">
                    {fmtDayEt(iso(r.at))} · {r.timeKnown ? fmtEt(iso(r.at)) : "time to be announced"}
                  </span>
                </span>
                <span className={s.historyVal}>
                  <span className="imp" data-imp={r.impact} aria-label={`${r.impact} impact`}>
                    <i />
                    <i />
                    <i />
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <div className={s.history}>
        <span className={s.historyHead}>
          Most at risk into the next event <Icon name="arrow" size={18} />
        </span>
        <ul className={s.historyList}>
          {home.atRisk.slice(0, 3).map((a) => (
            <li key={a.row.symbol}>
              <Link href={tradeHref(a.row.symbol)} className={s.historyRow}>
                <span className={s.historyIcon}>
                  <MarketLogo symbol={a.row.symbol} uri={a.row.logoUri} color={a.row.color} size={20} />
                </span>
                <span className={s.historyText}>
                  <span className={s.historyTitle}>{a.row.symbol}</span>
                  <span className="tiny faint">{a.event.title}</span>
                </span>
                <span className={s.historyVal}>
                  <span className="num" data-band-text={band(a.odds20)}>
                    {fmtProb(a.odds20)}
                  </span>
                  <span className={s.status}>liq odds at 20x</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

/* ---------- The live sections, read once per page ---------- */

/** Homepage: the live strips, why events matter, every market, the week, the next events priced, how it works, the app, then the live slider. */
export async function LiveSections() {
  const now = await requestNow();
  const data = await getLanding(now);
  return (
    <>
      <Strips data={data} now={now} />
      <Problem data={data} />
      <Markets data={data} />
      <Week data={data} now={now} />
      <Priced data={data} now={now} />
      <How data={data} />
      <Tour />
      <Odds data={data} />
    </>
  );
}

/** How it works page: why events matter, the live strips, the next events priced, every market, the week, the app. */
export async function HowLive() {
  const now = await requestNow();
  const data = await getLanding(now);
  return (
    <>
      <Problem data={data} />
      <Strips data={data} now={now} />
      <Priced data={data} now={now} />
      <Markets data={data} />
      <Week data={data} now={now} />
      <Tour />
    </>
  );
}

/**
 * The most recent release Brace froze quotes for (receipt or snapshot) among
 * the last few, with its Solana commitment; or the next release, whose
 * snapshot is still ahead. Once per request.
 */
const latestReceipt = cache(async (now: number) => {
  const slate = await getSlate();
  const recent = slate
    .filter((e) => Date.parse(e.at) <= now + 60 * 60_000)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 8);
  for (const e of recent) {
    const r = await getReceipt(e.slug).catch(() => null);
    if (r?.ok && r.data.lines.length) return { event: e, receipt: r.data, commitment: await getCommitment(e.slug).catch(() => null), next: null };
  }
  const next = (await getUpcoming(now))[0] ?? null;
  return { event: null, receipt: null, commitment: null, next };
});

/* ---------- Live strips ---------- */

function Strip({ label, children, aria, seconds }: { label: React.ReactNode; children: React.ReactNode; aria: string; seconds?: number }) {
  return (
    <div className={s.strip} aria-label={aria}>
      <span className={s.stripLabel}>{label}</span>
      <div className={s.ticker}>
        <div className={s.tickerTrack} style={seconds ? ({ "--ticker-s": `${seconds}s` } as React.CSSProperties) : undefined}>
          {children}
          <span aria-hidden="true" className={s.tickerDup}>
            {children}
          </span>
        </div>
      </div>
    </div>
  );
}

export function Strips({ data, now }: { data: LandingData; now: number }) {
  const items = [...data.home.markets].sort((a, b) => b.oiUsd - a.oiUsd).slice(0, 18);
  // World's markets lead (Brace trades them), then the odds data for questions World does not list.
  const crowd = data.home.crowdTicker.slice(0, 30);
  // Loop time from the text length (about 8 px a character), so the row moves at the Phoenix strip's ~55 px/s however many items it holds.
  const crowdSeconds = Math.max(70, Math.round(crowd.reduce((a, c) => a + c.title.length + (c.stale ? 18 : c.headline.length) + c.label.length + 12, 0) * 0.15));
  const ago = data.home.statsAt ? Math.max(1, Math.round((now - data.home.statsAt) / 1000)) : null;
  return (
    <div className={s.tickerWrap}>
      <Strip aria="Live marks from Phoenix" label={<>Live from <SourceBadge source="phoenix" />{ago !== null && ago < 3600 ? <span className="num"> · updated {ago}s ago</span> : null}</>}>
        {items.length ? (
          items.map((r) => (
            <Link key={r.symbol} href={tradeHref(r.symbol)} className={s.tick}>
              <MarketLogo symbol={r.symbol} uri={r.logoUri} color={r.color} size={16} />
              <strong>{r.symbol}</strong>
              <span className="num">{r.mark !== null ? fmtPrice(r.mark) : "—"}</span>
              {r.change24h !== null ? <span className={`num ${r.change24h >= 0 ? "up" : "down"}`}>{fmtMove(r.change24h, 2)}</span> : null}
            </Link>
          ))
        ) : (
          <span className={s.tick}>Source unavailable</span>
        )}
      </Strip>
      <Strip aria="What the crowd expects" label="What the crowd expects" seconds={crowdSeconds}>
        {crowd.length ? (
          crowd.map((c) => (
            <a key={c.key} href={c.url} className={s.tick} target="_blank" rel="noreferrer" title={c.source === "world" && !c.stale ? "Trade it on World" : undefined}>
              <strong>{c.title}</strong>
              <span className="num">{c.stale ? "Source unavailable" : c.headline}</span>
              <SourceBadge source={c.source} label={c.label} className="faint" />
            </a>
          ))
        ) : (
          <span className={s.tick}>Source unavailable</span>
        )}
      </Strip>
      <p className={`page tiny faint ${s.stripFoot}`}>
        Prediction markets traded <span className="num">$160.5B</span> in the 30 days to December 2 <Src k="pmVolume" />. Brace shows their odds as they are, with the
        source and a link.
      </p>
    </div>
  );
}

/* ---------- Why events matter ---------- */

const PROBLEM = [
  {
    value: "$200M",
    title: "in five minutes",
    body: "Crypto longs liquidated within five minutes of October's CPI print on November 10. Another tracker counts $178M in the first hour.",
    src: "cpiLongs" as SourceKey,
  },
  {
    value: "$716M",
    title: "in 24 hours",
    body: "Crypto futures liquidated around the same release, $589M of it longs.",
    src: "cpiFutures" as SourceKey,
  },
  {
    value: "$1.11B",
    title: "lost on one venue",
    body: "Front-end traders on Hyperliquid lost $1.11B between March 2025 and June 2026, $725M of it in fees and $226M in liquidations.",
    src: "hyperliquid" as SourceKey,
  },
  {
    value: "~$150B",
    title: "in 2025",
    body: "Forced liquidations across crypto derivatives last year, about $400M to $500M a day. Not every shock is on a calendar. The ones that are, Brace prices.",
    src: "liq2025" as SourceKey,
  },
];

export function Problem({ data }: { data: LandingData }) {
  const L = data.ladder;
  const r = L ? rungAt(L, 20) : null;
  return (
    <section id="problem" className={`page ${s.section}`} aria-labelledby="problem-h">
      <Head
        id="problem-h"
        tag="Why events matter"
        title="Releases do their damage in minutes."
        sub="A trading screen shows where you get liquidated. It doesn't show how likely that is before the next release. Prediction markets already price the release, and Brace puts that next to your position."
      />
      <div className={`${s.bento} reveal`}>
        <BentoCard item={PROBLEM[0]!} narrow>
          {L && r ? (
            <div className={s.flow}>
              <span className={s.flowCard} style={{ left: "8%", top: "16%" }}>
                <span className={s.flowLabel}>Quiet day</span>
                <span className={`num ${s.flowVal}`}>{fmtProb(r.long.quiet)}</span>
                <span className={s.flowPill} data-tone="calm">
                  {L.symbol} {r.leverage}x long
                </span>
              </span>
              <span className={s.flowCard} style={{ right: "6%", top: "15%" }}>
                <span className={s.flowLabel}>Liq level</span>
                <span className={`num ${s.flowVal}`}>−{pctMove(r.distance.long)}</span>
                <span className={s.flowPill} data-tone="calm">
                  from mark
                </span>
              </span>
              <span className={`${s.flowCard} ${s.flowHot}`} style={{ left: "34%", top: "52%" }}>
                <span className={s.flowLabel}>{L.event.short}</span>
                <span className={`num ${s.flowVal}`}>{fmtProb(r.long.event)}</span>
                <span className={s.flowPill} data-tone="hot">
                  through the event
                </span>
              </span>
              <svg className={s.flowLines} viewBox="0 0 400 300" aria-hidden="true">
                <path d="M70 90v90h90M330 90v90h-90" />
              </svg>
            </div>
          ) : (
            <SpikeChart />
          )}
        </BentoCard>
        <BentoCard item={PROBLEM[1]!}>
          <SpikeChart />
        </BentoCard>
        <BentoCard item={PROBLEM[2]!}>
          {L && r ? <DemoCard L={L} lev={r.leverage} /> : null}
        </BentoCard>
        <BentoCard item={PROBLEM[3]!} narrow>
          <div className={s.scan} aria-hidden="true">
            <span className={s.scanBeamL} />
            <span className={s.scanBeamR} />
            <span className={s.scanBox}>
              {Array.from({ length: 36 }, (_, i) => (
                <i key={i} data-on={[0, 1, 4, 5, 6, 7, 10, 11, 14, 21, 24, 25, 28, 30, 31, 35].includes(i) ? "" : undefined} />
              ))}
              <span className={s.scanCoin}>
                <span className={s.scanMark}>
                  <BraceMark size={34} />
                </span>
              </span>
            </span>
          </div>
        </BentoCard>
      </div>
    </section>
  );
}

/** Live: SOL long at 20x, same 90 minutes. Quiet vs through the event, and where it liquidates. */
function DemoCard({ L, lev }: { L: Ladder; lev: number }) {
  const r = rungAt(L, lev);
  return (
    <div className={s.compare}>
      <span className="tiny faint">
        Live: {L.symbol} long at {r.leverage}x, same 90 minutes
      </span>
      <CompareRow label="A quiet afternoon" p={r.long.quiet} />
      <CompareRow label={`Through ${L.event.short}`} p={r.long.event} strong />
      <span className="small">
        Liquidated <strong className="num">−{pctMove(r.distance.long)}</strong> from mark.
      </span>
      <span className="tiny faint">Modeled by Brace from {L.symbol}&apos;s volatility and its past moves on this release.</span>
    </div>
  );
}

function BentoCard({ item, narrow, children }: { item: (typeof PROBLEM)[number]; narrow?: boolean; children: React.ReactNode }) {
  return (
    <article className={s.bentoCard} data-narrow={narrow ? "" : undefined}>
      <div className={s.bentoTop}>
        <h3 className={s.h6}>
          <span className={`num ${s.bentoNum}`}>{item.value}</span> {item.title}
        </h3>
        <p>
          {item.body} <Src k={item.src} />
        </p>
      </div>
      <div className={s.bentoArt}>{children}</div>
    </article>
  );
}

function CompareRow({ label, p, strong }: { label: string; p: number; strong?: boolean }) {
  const w = Math.max(1.5, ((Math.log10(Math.max(p, 1e-5)) + 5) / 5) * 100);
  return (
    <div className={s.cmpRow}>
      <span className={s.cmpLabel}>{label}</span>
      <span className={s.cmpTrack} aria-hidden="true">
        <span data-strong={strong ? "" : undefined} style={{ width: `${w}%` }} />
      </span>
      <span className={`num ${s.cmpVal}`} data-band-text={strong ? band(p) : undefined}>
        {fmtProb(p)}
      </span>
    </div>
  );
}

/** Liquidations by five-minute bucket around a release: the shape, drawn, not data. */
function SpikeChart() {
  const h = [6, 8, 5, 9, 7, 10, 8, 12, 9, 96, 71, 38, 22, 15, 11, 9, 8, 10, 7, 6];
  return (
    <div className={s.spike} aria-hidden="true">
      <span className={s.spark} style={{ left: "47%", top: "10%" }} />
      <div className={s.spikeBars}>
        {h.map((v, i) => (
          <span key={i} style={{ height: `${v}%` }} data-hot={i >= 9 && i <= 11 ? "" : undefined} />
        ))}
      </div>
      <div className={s.spikeAxis}>
        <span>−45 min</span>
        <span className={s.spikePrint}>Release</span>
        <span>+45 min</span>
      </div>
    </div>
  );
}

/* ---------- Markets ---------- */

export async function Markets({ data }: { data: LandingData }) {
  const rows = [...data.home.markets].sort((a, b) => b.oiUsd - a.oiUsd).slice(0, 8);
  const pts = await sparks(rows.map((r) => r.symbol)).catch(() => ({}) as Record<string, number[]>);
  const by = (k: MarketRow["assetClass"]) => data.home.markets.filter((r) => r.assetClass === k).length;
  const chips = data.home.markets.length
    ? [
        `${data.home.markets.length} perps`,
        `${by("crypto")} crypto`,
        `${by("equities")} stocks`,
        `${by("fx")} FX`,
        `${by("commodities")} commodities`,
        `${data.home.calendar.length} events in the next 8 days`,
      ]
    : [];
  return (
    <section id="markets" className={`page ${s.section}`} aria-labelledby="markets-h">
      <Head
        id="markets-h"
        tag="Markets"
        title="Every Phoenix perp, with its next event"
        sub="Crypto, US stocks, FX and commodities, up to 100x. Each market shows the next event that moves it and the highest leverage that keeps liq odds under 1% through it."
      />
      {chips.length ? (
        <ul className={`${s.chips} reveal`}>
          {chips.map((c) => (
            <li key={c} className="num">
              {c}
            </li>
          ))}
        </ul>
      ) : null}
      <div className={`${s.mktGrid} stagger`}>
        {rows.map((r) => {
          const under1 = r.eventRisk ? Math.min(r.eventRisk.safeLeverage.long, r.eventRisk.safeLeverage.short) : null;
          return (
            <Link key={r.symbol} href={tradeHref(r.symbol)} className={s.mktCard}>
              <span className={s.mktTop}>
                <MarketLogo symbol={r.symbol} uri={r.logoUri} color={r.color} size={30} />
                <span className={s.mktName}>
                  <strong>{r.symbol}</strong>
                  <span className="tiny faint">{r.name}</span>
                </span>
                <span className={s.mktPx}>
                  <span className="num">{r.mark !== null ? fmtPrice(r.mark) : "—"}</span>
                  {r.change24h !== null ? <span className={`num tiny ${r.change24h >= 0 ? "up" : "down"}`}>{fmtMove(r.change24h, 2)}</span> : null}
                </span>
              </span>
              <Spark points={pts[r.symbol] ?? []} width={240} height={44} className={s.mktSpark} />
              <span className={s.mktFoot}>
                <span className="tiny faint">{r.nextEvent ? `Next: ${r.nextEvent.title}` : "No event in range"}</span>
                <span className="tiny num">{under1 ? `Under 1% up to ${Math.floor(under1)}x` : `${r.maxLeverage}x max`}</span>
              </span>
            </Link>
          );
        })}
      </div>
      <div className={`${s.center} reveal`}>
        <Link href="/markets" className="btn btn-lg">
          {data.home.markets.length ? `See all ${data.home.markets.length} markets` : "See all markets"} <Icon name="arrow" size={17} className="arrow" />
        </Link>
      </div>
    </section>
  );
}

/* ---------- Events ---------- */

const IMPACT_WORD = { high: "High impact", medium: "Medium impact", low: "Low impact" } as const;

function ImpactDots({ impact }: { impact: "high" | "medium" | "low" }) {
  return (
    <span className="imp" data-imp={impact} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

/**
 * A stroke icon from public/landing/icons.svg (the event types, the model's
 * three steps, the globe): one cached file instead of path data sent twice
 * (HTML and RSC payload) in every landing response.
 */
function SpriteIcon({ id, size = 22 }: { id: string; size?: number }) {
  return (
    <svg width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <use href={`/landing/icons.svg#${id}`} />
    </svg>
  );
}

/*
 * Events: the coming week as seven New York days (each with its events, or
 * "Quiet"), the next six events with countdown, impact, ET and local time and
 * the Phoenix perps each moves, then the seven kinds of event as cards. All
 * from `home.calendar` and `home.markets`, which the page already has.
 */
export function Week({ data, now }: { data: LandingData; now: number }) {
  // The week's events at medium impact and up (home.calendar drops the low ones), in time order.
  const upcoming = data.home.calendar.filter((r) => r.at >= now - 2 * 3600_000 && r.at < now + 7 * 86_400_000);
  const rows = upcoming.slice(0, 6);
  const days = weekDays(upcoming, now);
  const busy = days.filter((d) => d.rows.length).length;
  return (
    <section id="events" className={`page ${s.section}`} aria-labelledby="events-h">
      <Head
        id="events-h"
        tag="Events"
        title="Something moves your market almost every day."
        sub="One calendar for everything scheduled: US data, central banks at home and abroad, earnings on every stock perp, token unlocks, lock-up and options expiries, and games. Each event shows its impact, what the crowd expects where a market prices it, and the perps it moves."
      />
      <div className={`${s.wk} reveal`}>
        <div className={s.wkHead}>
          <p className={s.tblHead}>
            <strong>This week</strong>, from the live calendar <Src k="blsTimes" />
          </p>
          {upcoming.length ? (
            <span className={`num ${s.wkCount}`}>
              <Icon name="calendar" size={14} />
              {plural(upcoming.length, "event")} on {busy} of the next 7 days
            </span>
          ) : null}
        </div>
        {upcoming.length ? (
          <ol className={s.wkDays} aria-label="The next seven days in New York">
            {days.map((d) => (
              <li key={d.key} className={s.wkDay} data-today={d.today ? "" : undefined}>
                <span className={s.wkDow}>{d.today ? "Today" : d.dow}</span>
                <span className={`num ${s.wkNum}`}>
                  <span className="sr-only">{d.mon} </span>
                  {d.day}
                </span>
                {d.rows.length ? (
                  <span className={s.wkPills}>
                    {d.rows.slice(0, 2).map((r) => (
                      <span key={r.id} className={s.wkPill} data-imp={r.impact} title={r.title}>
                        {r.short}
                      </span>
                    ))}
                    {d.rows.length > 2 ? <span className={`num ${s.wkMore}`}>+{d.rows.length - 2}</span> : null}
                  </span>
                ) : (
                  <span className={s.wkQuiet}>Quiet</span>
                )}
              </li>
            ))}
          </ol>
        ) : null}
        {rows.length ? (
          <ol className={s.wkList} aria-label="This week's events">
            {rows.map((r) => {
              const at = iso(r.at);
              const moved = movesSummary(r, data.home.markets);
              return (
                <li key={r.id} className={s.wkItem}>
                  <span className={s.wkDate} aria-hidden="true">
                    <span>{fmtDowEt(at)}</span>
                    <strong className="num">{fmtDateNumEt(at)}</strong>
                  </span>
                  <span className={s.wkBody}>
                    <span className={s.wkMeta}>
                      <ImpactDots impact={r.impact} />
                      <span className="sr-only">{IMPACT_WORD[r.impact]}, </span>
                      {CATEGORY_LABEL[r.category]}
                    </span>
                    <Link href={eventHref(r)} className={s.wkTitle}>
                      {r.title}
                    </Link>
                    <span className={`num ${s.wkTime}`}>
                      {fmtDayEt(at)} · {r.timeKnown ? fmtEt(at) : "time to be announced"}
                      {r.timeKnown ? <LocalTime at={r.at} className={s.wkLocal} /> : null}
                    </span>
                    {moved.count ? (
                      <span className={s.wkMoves}>
                        {moved.named.length ? (
                          <span className={s.wkLogos} aria-hidden="true">
                            {moved.named.map((m) => (
                              <MarketLogo key={m.symbol} symbol={m.symbol} uri={m.logoUri} color={m.color} size={18} />
                            ))}
                          </span>
                        ) : null}
                        <span>
                          Moves {plural(moved.count, "perp")}: {moved.text}
                        </span>
                      </span>
                    ) : null}
                  </span>
                  <span className={`num ${s.wkIn}`}>
                    {r.at <= now ? (
                      "Released"
                    ) : r.timeKnown ? (
                      <>
                        in <Countdown to={at} serverNow={now} />
                      </>
                    ) : (
                      "Time TBA"
                    )}
                  </span>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="small faint">The calendar did not answer just now. The full calendar has every event.</p>
        )}
        <p className={`small muted ${s.wkFoot}`}>
          <SpriteIcon id="globe" size={16} />
          Every time also shows in your own time zone. The Fed&apos;s 2:00pm in New York is 00:30 in Mumbai and 03:00 in Singapore.
        </p>
      </div>
      <ul className={s.typeGrid} aria-label="Event types, examples and what they move">
        {EVENT_TYPES.map((t) => (
          <li key={t.id} className={`${s.typeCard} reveal`}>
            <span className={s.typeTop}>
              <span className={s.secIcon}>
                <SpriteIcon id={t.id} />
              </span>
              <span className={s.typeImp} data-imp={t.peak} title="The biggest events of this kind">
                <ImpactDots impact={t.peak} />
                {IMPACT_WORD[t.peak]}
              </span>
            </span>
            <h3 className={s.h6}>{t.t}</h3>
            <p className={s.typeEx}>{t.ex}</p>
            <span className={s.typeMoves}>
              <span className={s.pxLabel}>Can move</span>
              <span className={s.typeChips}>
                {t.moves.map((m) => (
                  <span key={m}>{m}</span>
                ))}
              </span>
            </span>
          </li>
        ))}
        <li className={`${s.typeCard} ${s.typeCta} reveal`}>
          <span className={s.secIcon}>
            <Icon name="calendar" size={22} />
          </span>
          {data.home.calendar.length ? (
            <p className={s.typeCtaN}>
              <strong className="num">{data.home.calendar.length}</strong> events in the next 8 days
            </p>
          ) : null}
          <Link href="/events" className="btn btn-primary btn-lg">
            Open the full calendar <Icon name="arrow" size={17} className="arrow" />
          </Link>
        </li>
      </ul>
    </section>
  );
}

/* ---------- How it works ---------- */

export function StepHead({ n, title, state }: { n: number; title: string; state: "Live" | "Next" }) {
  return (
    <>
      <span className={s.stepRow}>
        <span className={s.step}>{n}</span>
        <span className={s.stepState} data-state={state.toLowerCase()}>
          {state}
        </span>
      </span>
      <h3 className={s.h4}>{title}</h3>
    </>
  );
}

export function How({ data }: { data: LandingData }) {
  const h = data.home.heroes[0];
  const L = data.ladder;
  const hi = L ? rungAt(L, 20) : null;
  const lo = L ? rungAt(L, 5) : null;
  const sym = L?.symbol ?? "SOL";
  return (
    <section id="how" className={`page ${s.section}`} aria-labelledby="how-h">
      <Head
        id="how-h"
        tag="How it works"
        title={
          <>
            See the event. Know the odds. <br className={s.br} />
            Trade or take risk off.
          </>
        }
        sub="Four steps in one place. No spreadsheet of release times, no guessing what a print does to 20x."
      />
      <div className={s.rows}>
        <div className={s.stripes} aria-hidden="true" />
        <div className={s.rowItem}>
          <div className={`${s.rowText} reveal-left`}>
            <StepHead n={1} title="See what moves next" state="Live" />
            <p>Every scheduled event with a countdown, its impact, what the crowd expects where a market prices it, and the Phoenix markets it moves.</p>
            <Link href="/events" className={s.more}>
              Open the calendar <Icon name="arrow" size={16} />
            </Link>
          </div>
          <div className={`${s.rowArt} reveal-right`}>
            <span className={s.rowGlow} />
            <div className={s.glass}>
              <span className={s.glassTitle}>{h ? h.row.title : "Next events"}</span>
              {h?.world ? (
                <ul className={s.alerts}>
                  {h.world.outcomes.map((o, i) => (
                    <li key={o.ticker} style={{ opacity: 1 - i * 0.18 }}>
                      <span className={s.historyText}>
                        <span className={s.alertTitle}>{o.label}</span>
                        <span className="tiny faint">
                          <SourceBadge source="world" label="World" />
                        </span>
                      </span>
                      <span className={s.historyVal}>
                        <span className="num">{fmtProb(o.prob)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : h?.crowd ? (
                <ul className={s.alerts}>
                  {[...h.crowd.outcomes]
                    .filter((o) => !o.settled)
                    .sort((a, b) => b.prob - a.prob)
                    .slice(0, 4)
                    .map((o, i) => (
                      <li key={o.label} style={{ opacity: 1 - i * 0.18 }}>
                        <span className={s.historyText}>
                          <span className={s.alertTitle}>{o.label}</span>
                          <span className="tiny faint">
                            <SourceBadge source={h.crowd!.source} label={SOURCE_LABEL[h.crowd!.source]} />
                          </span>
                        </span>
                        <span className={s.historyVal}>
                          <span className="num">{fmtProb(o.prob)}</span>
                        </span>
                      </li>
                    ))}
                </ul>
              ) : (
                <ul className={s.alerts}>
                  {data.home.calendar.slice(0, 4).map((r, i) => (
                    <li key={r.id} style={{ opacity: 1 - i * 0.18 }}>
                      <span className={s.historyText}>
                        <span className={s.alertTitle}>{r.short}</span>
                        <span className="tiny faint num">{fmtDayEt(iso(r.at))}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
        <div className={`${s.rowItem} ${s.rowFlip}`}>
          <div className={`${s.rowText} reveal-right`}>
            <StepHead n={2} title="Know your liq odds" state="Live" />
            <p>
              For every market and position, the modeled chance price touches your liquidation level in the 90 minutes around the event, next to the same window on a
              quiet day.
            </p>
            <a href="#odds" className={s.more}>
              Try it on {sym} <Icon name="arrow" size={16} />
            </a>
          </div>
          <div className={`${s.rowArt} reveal-left`}>
            <div className={s.phone}>
              <span className={s.phoneNotch} />
              <div className={s.phoneHead}>
                <span>Liq odds at 20x</span>
                <span className="tiny faint">into each market&apos;s next event</span>
              </div>
              <ul className={s.phoneRows}>
                {data.home.atRisk.slice(0, 4).map((a) => {
                  const max = Math.max(...data.home.atRisk.slice(0, 4).map((q) => q.odds20), 0.0001);
                  return (
                    <li key={a.row.symbol}>
                      <span className={s.phoneSym}>{a.row.symbol}</span>
                      <span className={s.phoneBar}>
                        <span className="fill" style={{ width: `${Math.max(4, (a.odds20 / max) * 100)}%` }} data-band={band(a.odds20)} />
                      </span>
                      <span className="num" data-band-text={band(a.odds20)}>
                        {fmtProb(a.odds20)}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <span className={s.phoneTip}>
                <span className="live-dot" aria-hidden="true" /> live, worst side
              </span>
            </div>
          </div>
        </div>
        <div className={s.rowItem}>
          <div className={`${s.rowText} reveal-left`}>
            <StepHead n={3} title="Trade in a real terminal" state="Live" />
            <p>
              A live chart with events on the time axis, a streaming order book and trades, market, limit and stop orders, and a ticket that shows your liq odds through
              the next event before you place it.
            </p>
            <Link href="/trade/SOL" className={s.more}>
              Open the terminal <Icon name="arrow" size={16} />
            </Link>
          </div>
          <div className={`${s.rowArt} reveal-right`}>
            <span className={`${s.rowGlow} ${s.rowGlowTl}`} />
            <Link href="/trade/SOL" className={s.shot}>
              <Image src="/landing/terminal.jpg" alt="The Brace trade terminal on SOL-PERP: chart with the next event marked, order book and order ticket" width={1440} height={788} sizes="(min-width: 1100px) 640px, 92vw" />
            </Link>
          </div>
        </div>
        <div className={`${s.rowItem} ${s.rowFlip}`}>
          <div className={`${s.rowText} reveal-right`}>
            <StepHead n={4} title="Take risk off in one tap" state="Live" />
            <p>
              Timeout cuts leverage before the release in one signature, shows your odds before and after, and leaves a one-tap restore for when the window closes.
            </p>
            <p className={s.stepNext}>
              <strong>Also live:</strong> Hedge and Floor bought on World, in your own wallet. <strong>Next:</strong> a keeper that cuts and restores for you.
            </p>
            <Link href="/hedge" className={s.more} prefetch={false}>
              Hedge or neutralize a position <Icon name="arrow" size={16} />
            </Link>
            <a href="#roadmap" className={s.more}>
              See the roadmap <Icon name="arrow" size={16} />
            </a>
          </div>
          <div className={`${s.rowArt} reveal-left`}>
            <div className={`${s.glass} ${s.ticket}`}>
              <span className={s.stepState} data-state="live">
                Live: Timeout
              </span>
              <label className={s.tField}>
                <span>Play</span>
                <span className={s.tInput}>
                  Timeout · {sym} long <Icon name="bolt" size={16} />
                </span>
              </label>
              <label className={s.tField}>
                <span>Leverage through {L?.event.short ?? "the event"}</span>
                <span className={`num ${s.tInput}`}>
                  {hi?.leverage ?? 20}x → {lo?.leverage ?? 5}x <Icon name="arrow" size={16} />
                </span>
              </label>
              {hi && lo ? (
                <label className={s.tField}>
                  <span>Liq odds through it</span>
                  <span className={`num ${s.tInput}`}>
                    <span data-band-text={band(hi.long.event)}>{fmtProb(hi.long.event)}</span> →{" "}
                    <span data-band-text={band(lo.long.event)}>{fmtProb(lo.long.event)}</span>
                  </span>
                </label>
              ) : null}
              <span className={s.tCheck}>
                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m5 12.5 4.5 4.5L19 7.5" />
                </svg>
                Restores your leverage after the window
              </span>
            </div>
          </div>
        </div>
      </div>
      <div className={`${s.tryBox} reveal`}>
        <div className={s.tryHead}>
          <h3 className={s.h4}>Try it in 60 seconds</h3>
          <p className="muted">The path a judge or a first-time trader follows.</p>
          <Link href="/trade/SOL" className="btn btn-primary">
            Open SOL-PERP <Icon name="arrow" size={16} className="arrow" />
          </Link>
        </div>
        <ol className={s.trySteps}>
          <li>Open SOL-PERP. The next event sits on the chart&apos;s time axis.</li>
          <li>Set 20x on the ticket. Liq odds through that event appear before you place anything.</li>
          <li>Bring the leverage down until the odds sit where you want them, then place the trade.</li>
          <li>
            After the release, open its{" "}
            <Link href="/receipts" className="link">
              receipt
            </Link>{" "}
            to see how Brace&apos;s quote scored.
          </li>
        </ol>
      </div>
    </section>
  );
}

/* ---------- Liq odds, explained ---------- */

export function Odds({ data }: { data: LandingData }) {
  const L = data.ladder;
  if (!L) return null;
  const d20 = rungAt(L, 20);
  const d10 = rungAt(L, 10);
  return (
    <section id="odds" className={`page ${s.section}`} aria-labelledby="odds-h">
      <Head
        id="odds-h"
        tag="Liq odds, explained"
        title="Move the slider. Watch the risk."
        sub={
          <>
            Live on {L.symbol} through {L.event.title}. Higher leverage moves your liquidation level closer to the mark, and an event makes a big move more likely in a
            short window. Brace combines the two into one number.
          </>
        }
      />
      <div className={`${s.oddsGrid} reveal`}>
        <LeverageExplainer ladder={L} proof={{ ...pooled(BACKTEST.rows, "3.06%"), releases: BACKTEST.releases }} />
        <ol className={s.oddsSteps}>
          <li>
            <strong>Distance.</strong> Your margin and Phoenix&apos;s maintenance rate set how far price can move before you&apos;re liquidated. On {L.symbol} that is
            about <span className="num">{pctMove(d20.distance.long)}</span> at {d20.leverage}x
            {d10.leverage !== d20.leverage ? (
              <>
                {" "}
                and about <span className="num">{pctMove(d10.distance.long)}</span> at {d10.leverage}x
              </>
            ) : null}
            .
          </li>
          <li>
            <strong>Volatility.</strong> How much the market moves in 90 ordinary minutes, from its own recent history.
          </li>
          <li>
            <strong>The event.</strong> A jump at the release minute, sized from how this kind of event has moved the market before.
          </li>
          <li>
            <strong>Checked after.</strong> Brace freezes its quotes before each event and publishes how they scored on the{" "}
            <Link href="/receipts" className="link">
              receipts
            </Link>
            .
          </li>
        </ol>
      </div>
      <p className={`tiny faint ${s.oddsFoot}`}>
        A modeled estimate, not a guarantee. Isolated margin at Phoenix&apos;s maintenance rate <Src k="margin" />.
      </p>
    </section>
  );
}

/* ---------- The next events, priced ---------- */

/** The next high-impact events (one per kind), each with the crowd's odds and what it does to the Phoenix markets it moves. All from getLanding. */
export function Priced({ data, now }: { data: LandingData; now: number }) {
  const heroes = data.home.heroes.filter((h) => h.row.at > now).slice(0, 3);
  if (!heroes.length) return null;
  return (
    <section id="priced" className={`page ${s.section}`} aria-labelledby="priced-h">
      <Head
        id="priced-h"
        tag="Next up"
        title="The next events, priced"
        sub="When each one lands, what the prediction markets expect, and the liq odds it puts on the Phoenix markets it moves. The same live numbers as the app."
      />
      <div className={`${s.pxGrid} stagger`}>
        {heroes.map((h) => (
          <PricedCard key={h.row.id} h={h} now={now} />
        ))}
      </div>
    </section>
  );
}

function PricedCard({ h, now }: { h: HeroEvent; now: number }) {
  const r = h.row;
  const c = h.crowd;
  const moves = h.moves.slice(0, 3);
  return (
    <article className={s.pxCard} aria-labelledby={`px-${r.id}`}>
      <div className={s.pxTop}>
        <span className={s.pxKind}>
          <span className="imp" data-imp={r.impact} aria-label={`${r.impact} impact`}>
            <i />
            <i />
            <i />
          </span>
          {CATEGORY_LABEL[r.category]}
        </span>
        <span className={`num ${s.pxIn}`}>
          in <Countdown to={iso(r.at)} serverNow={now} />
        </span>
      </div>
      <div>
        <h3 id={`px-${r.id}`} className={s.h6}>
          <Link href={h.href} className={s.pxTitle}>
            {r.title}
          </Link>
        </h3>
        <p className="tiny faint num">
          {fmtDayEt(iso(r.at))} · {r.timeKnown ? fmtEt(iso(r.at)) : "time to be announced"}
          {r.timeKnown ? <LocalTime at={r.at} className={s.local} /> : null}
        </p>
      </div>
      <div className={s.pxBlock}>
        <span className={s.pxLabel}>{h.world ? "On World" : "The crowd expects"}</span>
        {h.world ? (
          <>
            <span className="small muted">{h.world.title}</span>
            <strong className={`num ${s.pxCrowd}`}>{h.world.headline}</strong>
            <span className="tiny faint">
              <Link href={`${h.href}#world`} className={s.pxSrc}>
                Trade on <SourceBadge source="world" label="World" />
              </Link>
              {c && !c.stale ? (
                <span>
                  {" "}
                  · also priced on <SourceBadge source={c.source} label={SOURCE_LABEL[c.source]} /> <span className="num">{c.headline}</span>
                </span>
              ) : null}
            </span>
          </>
        ) : c && !c.stale ? (
          <>
            <span className="small muted">{c.title}</span>
            <strong className={`num ${s.pxCrowd}`}>{c.headline}</strong>
            <span className="tiny faint">
              <a href={c.url} target="_blank" rel="noreferrer" className={s.pxSrc}>
                <SourceBadge source={c.source} label={SOURCE_LABEL[c.source]} /> <Icon name="external" size={12} />
              </a>
              {c.volumeUsd ? <span className="num"> · {fmtUsdCompact(c.volumeUsd)} traded</span> : null}
            </span>
          </>
        ) : (
          <span className="small faint">{c ? "Source unavailable" : "No prediction market prices this one."}</span>
        )}
      </div>
      <div className={s.pxBlock}>
        <span className={s.pxLabel}>
          On <SourceBadge source="phoenix" />
        </span>
        {h.marketsMoved ? (
          <span className="small muted">
            Moves {plural(h.marketsMoved, "market")} with <span className="num">{fmtUsdCompact(h.oiMoved)}</span> of open interest.
          </span>
        ) : (
          <span className="small faint">Phoenix did not answer just now.</span>
        )}
        {moves.length ? (
          <table className={s.pxTbl}>
            <caption className="sr-only">Markets {r.short} moves most</caption>
            <thead>
              <tr>
                <th scope="col">Market</th>
                <th scope="col">Typical move</th>
                <th scope="col">Liq odds, 20x</th>
              </tr>
            </thead>
            <tbody>
              {moves.map((m) => {
                const o = pickOdds(m.ladder, 20);
                return (
                  <tr key={m.symbol}>
                    <th scope="row">
                      <Link href={tradeHref(m.symbol)} className={s.pxSym}>
                        <MarketLogo symbol={m.symbol} uri={m.logoUri} size={16} />
                        {m.symbol}
                      </Link>
                    </th>
                    <td className="num">±{pctMove(m.move)}</td>
                    <td className="num" data-band-text={o ? band(o.worst) : undefined}>
                      {o ? fmtProb(o.worst) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : null}
      </div>
      <Link href={h.href} className={`${s.more} ${s.pxMore}`}>
        Open the event <Icon name="arrow" size={16} />
      </Link>
    </article>
  );
}

/* ---------- Inside the app ---------- */

const TOUR = [
  {
    src: "/landing/tour-event.jpg",
    alt: "The Fed decision page in Brace: the crowd's odds from Polymarket for each outcome, with how they moved over the last seven days",
    t: "A page for every event",
    b: "The crowd's odds and how they moved this week, then every Phoenix market the event moves, with its typical move and liq odds at 5x, 10x and 20x.",
    href: "/events",
    cta: "Browse the events",
    w: 1280,
    h: 800,
  },
  {
    src: "/landing/tour-market.jpg",
    alt: "The SOL market page in Brace: the chart with past releases and the move each caused (Fed +0.9%, jobs +1.5%, CPI −2.4%) and the next three marked",
    t: "What moved each market",
    b: "Past releases sit on the chart with the move each one caused. The next ones are marked, with liq odds for a new position at every leverage.",
    href: "/markets",
    cta: "See the markets",
    w: 1280,
    h: 800,
  },
  {
    src: "/landing/tour-board.jpg",
    alt: "The liquidation board in Brace: the largest Phoenix markets with liq odds at 5x, 10x and 20x, long and short, into the next release",
    t: "Where leverage breaks",
    b: "The largest markets side by side: liq odds long and short at 5x, 10x and 20x into the next release, and the leverage that keeps them under 1%.",
    href: "/board",
    cta: "Open the board",
    w: 2464,
    h: 1080,
    wide: true,
  },
];

export function Tour() {
  return (
    <section id="tour" className={`page ${s.section}`} aria-labelledby="tour-h">
      <Head
        id="tour-h"
        tag="Inside the app"
        title="Look around before you sign in"
        sub="Markets, events and the board are public, and any Phoenix wallet can be viewed read-only. These screens are from the live app on December 4."
      />
      <div className={s.tourGrid}>
        {TOUR.map((x, i) => (
          <Link
            key={x.href}
            href={x.href}
            className={`${s.tourCard} reveal`}
            data-wide={"wide" in x ? "" : undefined}
            style={{ animationDelay: `${i * 80}ms` }}
          >
            <span className={s.tourShot}>
              <Image
                src={x.src}
                alt={x.alt}
                width={x.w}
                height={x.h}
                sizes={"wide" in x ? "(min-width: 1340px) 1240px, 92vw" : "(min-width: 1340px) 610px, (min-width: 760px) 46vw, 92vw"}
              />
            </span>
            <span className={s.tourText}>
              <h3 className={s.h6}>{x.t}</h3>
              <span className={s.tourBody}>{x.b}</span>
              <span className={s.whoCta}>
                {x.cta} <Icon name="arrow" size={16} />
              </span>
            </span>
          </Link>
        ))}
      </div>
      <AppMore />
    </section>
  );
}

/** Three newer tools the screens above do not show, each with its own way in. Brace AI only when it is on. */
function AppMore() {
  const ai = aiEnabled();
  return (
    <div className={s.appMore}>
      <h3 id="more-h" className={`${s.h4} reveal`}>
        More in the app
      </h3>
      <div className={`${s.secGrid} ${s.appMoreGrid} stagger`} data-n={ai ? 3 : 2}>
        <article className={s.secCard}>
          <span className={s.secIcon}>
            <Icon name="target" size={22} />
          </span>
          <h3 className={s.h6}>Fix my odds</h3>
          <p>
            Pick the liq odds you accept through the next release. On the ticket, Brace takes the largest leverage that fits; on an open position, it opens Timeout at
            that leverage, one signature to cut and one tap to restore.
          </p>
          <Link href="/trade/SOL" className={`${s.more} ${s.solProof}`} prefetch={false}>
            Try it on SOL-PERP <Icon name="arrow" size={16} />
          </Link>
        </article>
        <article className={s.secCard}>
          <span className={s.secIcon}>
            <Icon name="bell" size={22} />
          </span>
          <h3 className={s.h6}>Alerts before the release</h3>
          <p>Rules per wallet: an odds line, a hold or a window, how far ahead, and where to send it, by browser push, email or Telegram.</p>
          <Link href="/alerts" className={`${s.more} ${s.solProof}`} prefetch={false}>
            Set an alert <Icon name="arrow" size={16} />
          </Link>
        </article>
        {ai ? (
          <article className={s.secCard}>
            <span className={s.secIcon}>
              <Icon name="spark" size={22} />
            </span>
            <h3 className={s.h6}>Brace AI</h3>
            <p>Ask about a market, an event or your own positions. Answers are read from Brace&apos;s live data: the calendar, the crowd, Phoenix markets and the liq-odds model.</p>
            <AskAbout className={`${s.more} ${s.solProof} ${s.askLink}`} prompt="What is the next release that moves SOL, and what are the liq odds at 20x through it?">
              Ask Brace AI
            </AskAbout>
          </article>
        ) : null}
      </div>
    </div>
  );
}

/* ---------- The venue, into the next event ---------- */

/** Dollars, with an exact zero as "$0" rather than "$0.00". */
const usd0 = (v: number) => (v > 0 ? fmtUsdCompact(v) : "$0");

const BAND_RANGE = { calm: "Under 1%", watch: "1% to 5%", danger: "5% to 25%", critical: "25% and up" } as const;

/** Every open position on Phoenix, priced through the next release: the venue scan the board serves, read through a 30 s memo. */
export async function Venue() {
  const now = await requestNow();
  const v = venueNow(await getVenueScan(now), now);
  if (!v) return null;
  const b = v.board;
  const total = b.notional || 1;
  const mult = fmtMultiple(b.expectedLiqUsd ?? 0, v.expectedLiqUsdQuiet);
  return (
    <section id="venue" className={`page ${s.section}`} aria-labelledby="venue-h">
      <Head
        id="venue-h"
        tag="The whole venue"
        title="Every open position, priced into the next event"
        sub="Phoenix positions are public on Solana. Brace reads every trader in Phoenix's index, prices each position through the next release, and publishes the totals. Wallets stay anonymous."
      />
      <div className={`${s.vnGrid} stagger`}>
        <div className={s.vnCard}>
          <p className={s.tblHead}>
            Into <strong>{v.event.title}</strong>, in <Countdown to={iso(v.event.at)} serverNow={now} className="num" />
          </p>
          <dl className={s.vnStats}>
            <div>
              <dt>Traders</dt>
              <dd className="num">
                <Ticker value={b.wallets.toLocaleString("en-US")} />
              </dd>
            </div>
            <div>
              <dt>Open positions</dt>
              <dd className="num">
                <Ticker value={b.positions.toLocaleString("en-US")} />
              </dd>
            </div>
            <div>
              <dt>Their open interest</dt>
              <dd className="num">
                <Ticker value={fmtUsdCompact(b.notional)} />
              </dd>
            </div>
            <div>
              <dt>Above 25% liq odds</dt>
              <dd className="num" data-band-text={b.notionalAbove25 > 0 ? "critical" : "calm"}>
                <Ticker value={usd0(b.notionalAbove25)} />
              </dd>
            </div>
          </dl>
          {b.expectedLiquidations !== undefined && b.expectedLiqUsd !== undefined ? (
            <p className="small muted">
              The model expects <span className="num">{b.expectedLiquidations.toFixed(2)}</span> liquidations (
              <span className="num">{fmtUsdCompact(b.expectedLiqUsd)}</span>) through the release
              {b.expectedLiquidationsQuiet !== undefined ? (
                <>
                  , against <span className="num">{b.expectedLiquidationsQuiet.toFixed(2)}</span> (<span className="num">{fmtUsdCompact(v.expectedLiqUsdQuiet)}</span>) in
                  a quiet window of the same length{mult ? <> ({mult})</> : null}
                </>
              ) : null}
              .
            </p>
          ) : null}
          {v.symbols.length ? (
            <p className="small muted">
              Most expected liquidated notional:{" "}
              {v.symbols.map((x, i) => (
                <span key={x.symbol}>
                  {i ? ", " : ""}
                  <Link href={tradeHref(x.symbol)} className="link">
                    {x.symbol}
                  </Link>{" "}
                  <span className="num">{fmtUsdCompact(x.expectedLiqUsd)}</span>
                </span>
              ))}
              .
            </p>
          ) : null}
        </div>
        <div className={s.vnCard}>
          <p className={s.tblHead}>
            <strong>Open interest by liq odds</strong> through the release
          </p>
          <ul className={s.vnBands}>
            {b.bands.map((x) => (
              <li key={x.band}>
                <span className={s.vnBandLabel}>
                  <span data-band-text={x.band}>{BAND_RANGE[x.band]}</span>
                  <span className="tiny faint">{BAND_LABEL[x.band]}</span>
                </span>
                <span className={s.vnBar} data-band={x.band} aria-hidden="true">
                  <span className="fill" style={{ width: `${Math.max(x.notional > 0 ? 1.5 : 0, (x.notional / total) * 100).toFixed(1)}%` }} />
                </span>
                <span className={`num ${s.vnBandVal}`}>
                  {usd0(x.notional)}
                  <span className="tiny faint"> · {plural(x.positions, "position")}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="tiny faint">
            Scanned {fmtAgo(iso(v.scannedAt), now)}
            {v.slot ? (
              <>
                {" "}
                at Solana slot <span className="num">{v.slot.toLocaleString("en-US")}</span>
              </>
            ) : null}
            . Liquidity-provider inventory is not in the trader index, so these totals are smaller than Phoenix&apos;s open interest.
          </p>
        </div>
      </div>
      <div className={`${s.center} reveal`}>
        <Link href="/board" className="btn btn-lg">
          Open the liquidation board <Icon name="arrow" size={17} className="arrow" />
        </Link>
      </div>
    </section>
  );
}

/* ---------- Why Solana: five claims, each linked to its proof ---------- */

const SOLANA_ICONS = {
  public: "M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12ZM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z",
  commit: "M9 12l2 2 4-4M12 3.5l7 3v5c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9v-5l7-3Z",
  fast: "M12 7v5l3 2M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Z",
  action: "M13 3.5 5.5 13H12l-1 7.5L18.5 11H12l1-7.5Z",
  wallet: "M4 7.5h14.5a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18V6.5A1.5 1.5 0 0 1 5.5 5H17M16 13.5h.01",
};

export async function WhySolana() {
  const now = await requestNow();
  const [scan, latest] = await Promise.all([storedVenueScan().catch(() => null), latestReceipt(now)]);
  const c = latest.commitment && latest.commitment.state === "confirmed" ? latest.commitment : null;
  const cov = scan?.coverage;
  const cards: { t: string; b: React.ReactNode; i: string; href: string; proof: string; ext?: boolean }[] = [
    {
      t: "Every position is public",
      b: cov ? (
        <>
          Phoenix keeps its order book on-chain, so Brace reads every trader in its index without a login:{" "}
          <span className="num">{cov.withPositions.toLocaleString("en-US")}</span> wallets, <span className="num">{fmtUsdCompact(cov.oiUsd)}</span> open, each position priced.
        </>
      ) : (
        "Phoenix keeps its order book on-chain, so Brace reads every trader in its index without a login and prices each position."
      ),
      i: SOLANA_ICONS.public,
      href: "/board",
      proof: "The whole venue, priced",
    },
    {
      t: "Quotes committed before the print",
      b: "An hour before each release Brace writes the SHA-256 of its frozen quotes to Solana in a memo. Anyone can recompute it from the published JSON.",
      i: SOLANA_ICONS.commit,
      href: latest.event ? `/r/${latest.event.slug}` : "/receipts",
      proof: c ? "The latest commitment, with Verify" : "Receipts and their commitments",
    },
    {
      t: "Fast and cheap enough for a window",
      b: "A Timeout cuts leverage minutes before a release and restores it after. Sub-second blocks land both inside the window, for fees far below the trades' own.",
      i: SOLANA_ICONS.fast,
      href: c ? c.explorer : "/receipts",
      proof: c ? "A Brace memo on Solscan: its slot, time and fee" : "Brace's memos on Solscan, from each receipt",
      ext: !!c,
    },
    {
      t: "Odds inside the wallet",
      b: "A Solana Action serves a position's liq odds to any wallet that renders Blinks, with a reduce-only order the trader signs there.",
      i: SOLANA_ICONS.action,
      href: "/actions.json",
      proof: "The Action's manifest",
    },
    {
      t: "One wallet for perps and outcomes",
      b: "USDC margin on Phoenix and World's outcome tokens sit in the same self-custodial wallet, and the trader signs every transaction.",
      i: SOLANA_ICONS.wallet,
      href: "/portfolio",
      proof: "Positions and World holdings, one portfolio",
    },
  ];
  return (
    <section id="solana" className={`page ${s.section}`} aria-labelledby="sol-h">
      <Head
        id="sol-h"
        tag="Why Solana"
        title="Event trading needs everything public, fast and cheap."
        sub="Five claims, each linked to something you can check."
      />
      <div className={`${s.secGrid} ${s.solGrid} stagger`}>
        {cards.map((x) => (
          <article key={x.t} className={s.secCard}>
            <span className={s.secIcon}>
              <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d={x.i} />
              </svg>
            </span>
            <h3 className={s.h6}>{x.t}</h3>
            <p>{x.b}</p>
            {x.ext ? (
              <a href={x.href} className={`${s.more} ${s.solProof}`} target="_blank" rel="noopener noreferrer">
                {x.proof} <Icon name="external" size={15} />
              </a>
            ) : (
              <Link href={x.href} className={`${s.more} ${s.solProof}`} prefetch={false}>
                {x.proof} <Icon name="arrow" size={16} />
              </Link>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

export function CardGrid({ cards }: { cards: { t: string; b: string; i: string }[] }) {
  return (
    <div className={`${s.secGrid} stagger`}>
      {cards.map((x) => (
        <article key={x.t} className={s.secCard}>
          <span className={s.secIcon}>
            <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d={x.i} />
            </svg>
          </span>
          <h3 className={s.h6}>{x.t}</h3>
          <p>{x.b}</p>
        </article>
      ))}
    </div>
  );
}

/* ---------- Self-custody ---------- */

const SECURITY = [
  {
    t: "Your keys, always",
    b: "Sign in with email, Google or X and Privy creates a self-custodial Solana wallet for you. Or connect Phantom, Solflare or Backpack. Brace never holds a key.",
    i: "M12 3.5 4.5 6.5v5c0 4.4 3.2 7.7 7.5 9 4.3-1.3 7.5-4.6 7.5-9v-5L12 3.5Z",
  },
  {
    t: "Simulated before you sign",
    b: "Every order, deposit and withdrawal is built and simulated on Solana mainnet first, then shown in plain words with its fees. Nothing moves until you approve it.",
    i: "M5 12.5 9.5 17 19 7.5",
  },
  {
    t: "Settles on Phoenix",
    b: "Orders go straight to Phoenix's on-chain order book. Brace is the interface, not a broker or custodian, and your account is yours on-chain.",
    i: "M4.5 19.5h15M7 15.5h10M9.5 11.5h5M12 4.5v7",
  },
  {
    t: "Nothing to leak",
    b: "No user database. Brace keeps your public wallet address in a cookie, and your alert channels only if you turn alerts on.",
    i: "M7 10.5V8a5 5 0 0 1 10 0v2.5M5.5 10.5h13v9h-13z",
  },
];

export function Security() {
  return (
    <section id="security" className={`page ${s.section}`} aria-labelledby="sec-h">
      <Head id="sec-h" tag="Self-custody" title="Your wallet. Your signature." sub="Trading on Brace works like using your own wallet, because it is your own wallet." />
      <CardGrid cards={SECURITY} />
      <div className={`${s.center} reveal`}>
        <Link href="/terms#privacy" className={s.more}>
          Read exactly what Brace stores <Icon name="arrow" size={16} />
        </Link>
      </div>
    </section>
  );
}

/* ---------- Data sources ---------- */

type SourceLine = { text: string; brands?: Brand[]; icon?: "vol" | "jumps" | "check"; href?: string };

/** A brand's official mark on a fixed 32 px tile (no layout shift), lazy: the section is far below the fold. */
function BrandTile({ b, link = true }: { b: Brand; link?: boolean }) {
  const img = (
    // eslint-disable-next-line @next/next/no-img-element -- sub-3 KB local marks at a fixed size; the optimiser would only add a hop.
    <img src={b.src} alt={link ? b.name : ""} width={b.fill ? 32 : 20} height={b.fill ? 32 : 20} loading="lazy" decoding="async" />
  );
  const props = { className: s.srcTile, "data-fill": b.fill ? "" : undefined, style: b.bg ? { background: b.bg } : undefined, title: link ? b.name : undefined };
  return link ? (
    <a href={b.href} target="_blank" rel="noopener noreferrer" {...props}>
      {img}
    </a>
  ) : (
    <span {...props}>{img}</span>
  );
}

function SourceRow({ line, stack }: { line: SourceLine; stack?: boolean }) {
  const one = line.brands?.length === 1 ? line.brands[0]! : null;
  const body = (
    <>
      {line.brands ? (
        <span className={s.srcTiles}>
          {line.brands.map((b) => (
            <BrandTile key={b.name} b={b} link={!one} />
          ))}
        </span>
      ) : line.icon ? (
        <span className={s.srcTile} data-icon="">
          <SpriteIcon id={line.icon} size={18} />
        </span>
      ) : null}
      <span className={s.srcText}>{line.text}</span>
      {(one || line.href) && !stack ? <Icon name={one ? "external" : "arrow"} size={14} className={s.srcGo} /> : null}
    </>
  );
  if (one)
    return (
      <a href={one.href} target="_blank" rel="noopener noreferrer" className={s.srcRow} data-stack={stack ? "" : undefined}>
        {body}
      </a>
    );
  if (line.href)
    return (
      <Link href={line.href} className={s.srcRow}>
        {body}
      </Link>
    );
  return (
    <div className={s.srcRow} data-stack={stack ? "" : undefined}>
      {body}
    </div>
  );
}

export function Sources() {
  // Venues first (where trades happen), then the read-only odds data.
  const B = BRANDS;
  const groups: { h: string; id: string; lines: SourceLine[] }[] = [
    {
      h: "Where you trade",
      id: "trading",
      lines: [
        { text: "Phoenix perps: markets, order book, trades, accounts", brands: [B.phoenix] },
        { text: "World prediction markets: Up/Down rounds and its economics, finance, crypto, politics and culture markets, live prices, orders landed through World's Lander", brands: [B.world] },
        { text: "Solana mainnet: balances and transactions", brands: [B.solana] },
      ],
    },
    {
      h: "Odds data (read only)",
      id: "crowd",
      lines: [
        { text: "Jupiter Prediction Markets (Polymarket's books on Solana), beside World's price where both list a question", brands: [B.jupiter] },
        { text: "Polymarket, for price history and what neither World nor Jupiter lists", brands: [B.polymarket] },
        { text: "Hyperliquid outcome markets", brands: [B.hyperliquid] },
      ],
    },
    {
      h: "Brace's model",
      id: "model",
      lines: [
        { text: "Volatility from each market's own history", icon: "vol" },
        { text: "Event jumps fitted on past events", icon: "jumps" },
        { text: "Every quote scored after the fact", icon: "check", href: "/calibration" },
      ],
    },
    {
      h: "Calendar",
      id: "calendar",
      lines: [
        { text: "BLS, BEA, Census, ISM and University of Michigan", brands: [B.bls, B.bea, B.census, B.ism, B.umich] },
        { text: "The Federal Reserve, ECB, Bank of England and Bank of Japan", brands: [B.fed, B.ecb, B.boe, B.boj] },
        { text: "Nasdaq and NYSE earnings dates via Phoenix", brands: [B.nasdaq, B.nyse] },
        { text: "DefiLlama unlocks", brands: [B.defillama] },
        { text: "Deribit expiries", brands: [B.deribit] },
        { text: "ESPN", brands: [B.espn] },
      ],
    },
  ];
  return (
    <section id="sources" className={`page ${s.section}`} aria-labelledby="src-h">
      <Head id="src-h" tag="Data sources" title="Where every number comes from" sub="Public, named and linked from the page that uses it. When a source is down, Brace says so instead of guessing." />
      <div className={s.srcGrid}>
        {groups.map((g) => (
          <section key={g.id} className={`${s.srcCard} reveal`} data-group={g.id} aria-labelledby={`src-${g.id}`}>
            <span className={s.srcHeadRow}>
              <h3 id={`src-${g.id}`} className={s.srcHead}>
                {g.h}
              </h3>
              {g.id === "model" ? <BraceMark size={22} /> : <span className={`num ${s.srcN}`}>{plural(g.lines.reduce((n, l) => n + (l.brands?.length ?? 0), 0), "source")}</span>}
            </span>
            <ul className={s.srcList}>
              {g.lines.map((l) => (
                <li key={l.text}>
                  <SourceRow line={l} stack={g.id === "calendar"} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </section>
  );
}

/* ---------- Who it's for ---------- */

const WHO = [
  { who: "Daily perp traders", line: "Size into the Fed, an earnings call or an unlock knowing what it does to 20x.", href: "/trade/SOL", cta: "Open the terminal", art: "checker", icon: "M4 19.5h16M6.5 16V11M10.5 16V6M14.5 16v-7M18.5 16V8.5" },
  { who: "New to leverage", line: "See the risk in plain numbers before your first trade, and the leverage that keeps it under 1%.", href: "/markets", cta: "Explore the markets", art: "grid", icon: "M12 3.5 4.5 6.5v5c0 4.4 3.2 7.7 7.5 9 4.3-1.3 7.5-4.6 7.5-9v-5L12 3.5Z" },
  { who: "Wallets and venues", line: "Liq odds and the event calendar as a public JSON API, ready for your own perps tab.", href: "/api/v1/events", cta: "Read the API", art: "blocks", icon: "M8 7 3.5 12 8 17M16 7l4.5 5-4.5 5M13.5 4.5l-3 15" },
];

export function Who() {
  return (
    <section id="who" className={`page ${s.section}`} aria-labelledby="who-h">
      <Head
        id="who-h"
        tag="Who it's for"
        title="Built for whoever holds through the next event"
        sub="Whether you trade every day, are about to place your first leveraged trade, or run a wallet that wants this number on its own perps tab."
      />
      <div className={`${s.whoGrid} stagger`}>
        {WHO.map((w, i) => (
          <Link key={w.who} href={w.href} className={s.whoCard}>
            <span className={s.whoTop}>
              <h3 className={s.h6}>{w.who}</h3>
              <span className={s.whoLine}>{w.line}</span>
            </span>
            <span className={s.whoArt} data-art={w.art}>
              <svg width="76" height="76" viewBox="0 0 24 24" aria-hidden="true" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <defs>
                  <linearGradient id={`who-g-${i}`} x1="0" y1="24" x2="24" y2="0" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#8b6cff" />
                    <stop offset="0.6" stopColor="#c4b5ff" />
                    <stop offset="1" stopColor="#ffffff" />
                  </linearGradient>
                </defs>
                <path d={w.icon} stroke={`url(#who-g-${i})`} />
              </svg>
              <span className={s.whoCta}>
                {w.cta} <Icon name="arrow" size={16} />
              </span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

/* ---------- The model's backtest, as one proof card ---------- */

/** Two years of releases replayed against the model (v2.1): expected touches against observed. */
function BacktestCard() {
  const ref = MODEL_BACKTEST.series.reference;
  const all = ref.event.all;
  const lev20 = ref.byLeverage.find((l) => l.leverage === 20);
  return (
    <ProofCard
      href="/calibration"
      icon="receipt"
      foot={
        <span className={s.more} style={{ margin: 0 }}>
          See the backtest <Icon name="arrow" size={16} />
        </span>
      }
    >
      {ref.releases} jobs, CPI and Fed releases since {spanLabelOf(ref.span)} replayed minute by minute: the model expected{" "}
      <span className="num">{Math.round(all.expectedHits)}</span> liquidation touches across <span className="num">{all.n.toLocaleString("en-US")}</span> quotes, and{" "}
      <span className="num">{all.hits}</span> happened.
      {lev20 ? (
        <>
          {" "}
          At 20x it quoted <span className="num">{fmtProb(lev20.meanP)}</span>; <span className="num">{fmtProb(lev20.hitRate)}</span> were touched.
        </>
      ) : null}
    </ProofCard>
  );
}

/** "This week": what people did with Brace over the last seven days (/stats). Hidden until something is counted. */
async function ThisWeek() {
  const now = await requestNow();
  const w = await usageWeek(now).catch(() => null);
  if (!w || w.walletViews + w.quotes + w.phoenixOrders + w.worldHedges === 0) return null;
  const items: [string, number][] = [
    ["Wallets checked", w.wallets],
    ["Liq odds quotes served", w.quotes],
    ["Phoenix orders confirmed", w.phoenixOrders],
    ["World hedges landed", w.worldHedges],
  ];
  return (
    <section className={s.usage} aria-labelledby="week-h">
      <h3 id="week-h" className={s.usageHead}>
        This week on Brace{" "}
        <a href="/stats" className="faint small">
          /stats
        </a>
      </h3>
      <dl className={s.vnStats} data-four="">
        {items.map(([label, n]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="num">
              <Ticker value={n.toLocaleString("en-US")} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function spanLabelOf(span: { from: string } | null): string {
  return span ? new Date(span.from).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) : "2024";
}

async function LatestReceipt() {
  const now = await requestNow();
  const { event, receipt, commitment, next } = await latestReceipt(now);
  if (event && receipt) {
    const settled = receipt.state === "settled";
    return (
      <ProofCard
        href={`/r/${event.slug}`}
        icon="receipt"
        foot={
          commitment && commitment.state === "confirmed" ? (
            <span className="muted">
              Committed on Solana before the release: SHA-256 {commitment.sha256.slice(0, 10)}…, Verify on the receipt.
            </span>
          ) : (
            <span className={s.more} style={{ margin: 0 }}>
              Open the receipt <Icon name="arrow" size={16} />
            </span>
          )
        }
      >
        {event.title}, {fmtDayEt(event.at)}: {settled ? "scored" : "frozen"} liq odds for <span className="num">{receipt.summary.positions.toLocaleString("en-US")}</span> open Phoenix
        positions
        {settled && receipt.summary.touched !== null ? (
          <>
            ; <span className="num">{receipt.summary.touched}</span> touched against <span className="num">{receipt.summary.expectedTouches.toFixed(1)}</span> expected.
          </>
        ) : (
          <>, scored when the window closes.</>
        )}
      </ProofCard>
    );
  }
  if (!next) return null;
  return (
    <ProofCard
      href={`/r/${next.slug}`}
      icon="receipt"
      foot={
        <span className="muted">
          Snapshot in <Countdown to={new Date(Date.parse(next.at) - 60 * 60_000).toISOString()} serverNow={now} className="num" />
        </span>
      }
    >
      The first live receipt is {next.phrase}: an hour before, Brace freezes the liq odds of every open Phoenix position and writes their SHA-256 to Solana; when the
      window closes it scores each one against the mark.
    </ProofCard>
  );
}

/* ---------- Proof: the backtest, live receipts, this week, then who has asked for this ---------- */

export function Proof() {
  return (
    <section id="proof" className={`page ${s.section}`} aria-labelledby="proof-h">
      <Head
        id="proof-h"
        tag="Proof"
        title="Receipts, not testimonials"
        sub="Two years of releases replayed, every live quote committed to Solana before the print and scored after it, and every other number read from Phoenix, the calendar or the crowd within the last minute."
      />
      <Suspense fallback={<div className={s.proofGrid} style={{ minHeight: 760 }} aria-busy="true" />}>
        <ProofCards
          lead={
            <>
              <BacktestCard />
              <Suspense fallback={<div className={`${s.slideCard} ${s.proofCard}`} style={{ minHeight: 220 }} aria-busy="true" />}>
                <LatestReceipt />
              </Suspense>
            </>
          }
        />
      </Suspense>
      <Suspense fallback={null}>
        <ThisWeek />
      </Suspense>
      <References />
    </section>
  );
}

function ProofCard({ href, icon, children, foot }: { href: string; icon: IconName; children: React.ReactNode; foot: React.ReactNode }) {
  return (
    <Link href={href} className={`${s.slideCard} ${s.proofCard}`}>
      <span className={`${s.h6} ${s.quote}`}>{children}</span>
      <span className={s.author}>
        <span className={s.avatar}>
          <Icon name={icon} size={28} />
        </span>
        {foot}
      </span>
    </Link>
  );
}

/** The live proof cards; `lead` (the backtest and the latest receipt) opens the same grid. */
export async function ProofCards({ lead }: { lead?: React.ReactNode }) {
  const now = await requestNow();
  const [{ home }, cal, calendar] = await Promise.all([getLanding(now), getCalibration().catch(() => null), getCalendar(now).catch(() => null)]);
  const oi = home.markets.reduce((a, r) => a + r.oiUsd, 0);
  const vol = home.markets.reduce((a, r) => a + r.volume24hUsd, 0);
  const n = cal?.data.totalPositions ?? 0;
  const settled = cal?.data.events.filter((e) => e.state === "settled").length ?? 0;
  const under1 = cal?.data.buckets.find((b) => b.lo === 0);
  const liquidated = under1 ? Math.round(under1.n * under1.touchedShare) : null;
  const ahead = calendar?.filter((e) => Date.parse(e.at) > now) ?? [];
  const earnings = ahead.filter((e) => e.kind === "earnings").length;
  const crowd = home.crowdTicker.filter((c) => !c.stale);
  const sources = [...new Map(crowd.map((c) => [c.source, { source: c.source, label: c.label }])).values()];
  return (
    <div className={`${s.proofGrid} stagger`}>
      {lead}
      <ProofCard href="/markets" icon="markets" foot={<span className="muted">Phoenix public API, refreshed every 15 seconds.</span>}>
        {home.markets.length ? (
          <>
            <Ticker className="num" value={fmtUsdCompact(oi)} /> of open interest and <Ticker className="num" value={fmtUsdCompact(vol)} /> traded in 24 hours
            across <Ticker className="num" value={String(home.markets.length)} /> Phoenix markets, each with its next event priced.
          </>
        ) : (
          "Phoenix's public API did not answer just now. The figures come back as soon as it does."
        )}
      </ProofCard>
      <ProofCard
        href="/calibration"
        icon="receipt"
        foot={
          <span className={s.more} style={{ margin: 0 }}>
            See the calibration chart <Icon name="arrow" size={16} />
          </span>
        }
      >
        {n > 0 ? (
          <>
            <Ticker className="num" value={n.toLocaleString("en-US")} /> quotes scored so far
            {settled > 0 ? (
              <>
                {" "}
                across <span className="num">{plural(settled, "settled event")}</span>
              </>
            ) : null}
            .
            {under1 && under1.n > 0 && liquidated !== null ? (
              <>
                {" "}
                Of positions Brace put under 1%, <span className="num">{liquidated.toLocaleString("en-US")}</span> {liquidated === 1 ? "was" : "were"} liquidated through the
                event.
              </>
            ) : null}
          </>
        ) : (
          "The record starts with the first scored event. Every receipt after it stays public."
        )}
      </ProofCard>
      {ahead.length ? (
        <ProofCard
          href="/events"
          icon="calendar"
          foot={
            <span className={s.more} style={{ margin: 0 }}>
              Open the calendar <Icon name="arrow" size={16} />
            </span>
          }
        >
          <span className="num">{ahead.length.toLocaleString("en-US")}</span> scheduled events on the calendar for the next 60 days
          {earnings > 0 ? (
            <>
              , <span className="num">{earnings.toLocaleString("en-US")}</span> of them earnings on Phoenix stock perps
            </>
          ) : null}
          , each mapped to the markets it moves.
        </ProofCard>
      ) : null}
      {crowd.length ? (
        <ProofCard href="/predictions" icon="odds" foot={<span className="muted">Public prediction markets, each linked to its source.</span>}>
          Crowd odds on <span className="num">{plural(crowd.length, "question")}</span> the calendar asks, read live from <SourceList items={sources} /> and never edited.
        </ProofCard>
      ) : null}
    </div>
  );
}

function RefMark({ who, mark }: { who: string; mark: Reference["mark"] }) {
  if ("photo" in mark) {
    return (
      <span className={s.refMark} data-photo="">
        {/* eslint-disable-next-line @next/next/no-img-element -- a 1–3 KB self-hosted 96 px photo at a fixed 40 px. */}
        <img src={mark.photo} alt={who} width={40} height={40} className={s.refPhoto} decoding="async" />
      </span>
    );
  }
  return (
    <span className={s.refMark} data-fill={mark.fill ? "" : undefined}>
      {/* eslint-disable-next-line @next/next/no-img-element -- the same sub-3 KB local marks as the hero rows, at a fixed size. */}
      <img src={mark.src} alt={`${mark.name} logo`} width={mark.fill ? 40 : Math.round((mark.w * 20) / 18)} height={mark.fill ? 40 : 20} className={s.refLogo} decoding="async" />
    </span>
  );
}

/** The hackathon brief's quote and its judges line live on the About page, not among the references. */
const BRIEF_SOURCE = "Hackathon brief";

export function BriefQuote() {
  const r = REFERENCES.find((x) => x.source === BRIEF_SOURCE);
  if (!r) return null;
  return (
    <section id="brief" className={`page ${s.section}`} aria-labelledby="brief-h">
      <Head id="brief-h" tag="The brief" title="Built for the Perps and Prediction Markets hackathon" />
      <a href={r.href} className={`${s.refCard} reveal`} target="_blank" rel="noopener noreferrer" style={{ maxWidth: 760, marginInline: "auto" }}>
        <span className={s.refWho}>
          <RefMark who={r.who} mark={r.mark} />
          <span className={s.refName}>
            <strong>{r.who}</strong>
            <span>{r.role}</span>
          </span>
        </span>
        <blockquote className={s.refQuote}>“{r.quote}”</blockquote>
        <span className={s.refContext}>{r.context}</span>
        <span className={s.refSource}>
          <span>
            {r.source} · {r.date}
          </span>
          <Icon name="external" size={15} />
        </span>
      </a>
    </section>
  );
}

export function References() {
  return (
    <div className={s.refs}>
      <div className={`${s.refsHead} reveal`}>
        <h3 id="refs-h" className={s.h4}>
          Who&apos;s asking for this
        </h3>
        <p className="muted">
          Builders, investors and market data on the problem Brace works on, quoted from the source. None of them is about Brace or endorses it.
        </p>
      </div>
      <ul className={s.refGrid} aria-labelledby="refs-h">
        {REFERENCES.filter((r) => r.source !== BRIEF_SOURCE).map((r) => (
          <li key={r.href} className="reveal">
            <a href={r.href} className={s.refCard} target="_blank" rel="noopener noreferrer">
              <span className={s.refWho}>
                <RefMark who={r.who} mark={r.mark} />
                <span className={s.refName}>
                  <strong>{r.who}</strong>
                  <span>{r.role}</span>
                </span>
              </span>
              <blockquote className={s.refQuote}>“{r.quote}”</blockquote>
              <span className={s.refContext}>{r.context}</span>
              <span className={s.refSource}>
                <span>
                  {r.source} · {r.date}
                </span>
                <Icon name="external" size={15} />
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------- Roadmap: a dated changelog of what's live and what's next ---------- */

export function Roadmap() {
  return (
    <Changelog
      className={s.section}
      heading={<Head id="road-h" tag="Roadmap" title="What's live, what's next" sub="Built in public since Dec 3. Every shipped line links the commit that shipped it." />}
    />
  );
}

/* ---------- FAQ ---------- */

const FAQ = [
  {
    q: "What is Brace Markets?",
    a: "A place to trade Phoenix perps (crypto, stocks, FX and commodities) and World prediction markets on Solana, with every scheduled event that moves them on one calendar, and the odds each event liquidates your position.",
  },
  {
    q: "How do I start?",
    a: "Sign in with email, Google or X, and Privy creates a self-custodial Solana wallet for you. Or connect Phantom, Solflare or Backpack. Deposit USDC from Portfolio, then trade from the terminal.",
  },
  {
    q: "Which events does Brace track?",
    a: "US data, central banks at home and abroad, earnings on every stock perp, token unlocks, lock-up and options expiries, and games. If it's scheduled and it moves a Phoenix market, it belongs on the calendar.",
  },
  {
    q: "Does Brace hold my funds?",
    a: "No. Your funds stay in your own Phoenix account on Solana. Brace builds and simulates each transaction, and you sign it in your wallet.",
  },
  {
    q: "What are liq odds?",
    a: "A modeled estimate of the chance price reaches your liquidation level in the 90 minutes around an event. It combines the market's volatility with a jump sized from how that kind of event has moved it before, and Brace publishes how its estimates scored after each event.",
  },
  {
    q: "Does a low number mean I'm safe?",
    a: "No. Liq odds are estimates, and shocks that aren't on any calendar still happen. Read 1% as one in a hundred, not never.",
  },
  {
    q: "Where do the crowd odds come from?",
    a: "World first: where World lists a question, its own price leads and you can trade it there. Jupiter Prediction Markets (Polymarket's books on Solana), Polymarket and Hyperliquid's outcome markets are read as data beside it, and fill in what World does not list. Each one shows its source and a link, and Brace never edits them. Brace's own trades happen on World and Phoenix.",
  },
  {
    q: "What does it cost?",
    a: "Brace is free. You pay Phoenix's trading fees and Solana's network fees, and both show before you sign.",
  },
  {
    q: "Can I look at a wallet without signing in?",
    a: "Yes. Markets, events and the board are public, and any Phoenix wallet can be viewed read-only from Portfolio.",
  },
];

export function Faq() {
  return (
    <section id="faq" className={`page ${s.section}`} aria-labelledby="faq-h">
      <Head id="faq-h" title="Questions, answered" sub="Short answers. The long ones are in the docs and on the terms page." />
      <div className={s.faq}>
        {FAQ.map((f, i) => (
          <details key={f.q} className={`${s.faqItem} reveal`} open={i === 0}>
            <summary>
              <h3 className={s.h6}>{f.q}</h3>
              <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="m5 9 7 7 7-7" />
              </svg>
            </summary>
            <p>{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

/* ---------- Final CTA ---------- */

export function FinalCta() {
  return (
    <section className={`page ${s.section} ${s.ctaSection}`} aria-labelledby="cta-h">
      <div className={`${s.ctaText} reveal-left`}>
        <Suspense fallback={<span className="eyebrow">Get started</span>}>
          <CtaTag />
        </Suspense>
        <h2 id="cta-h" className={s.h3}>
          Trade the next event with your eyes open.
        </h2>
        <p className={s.sub} style={{ textAlign: "left", marginInline: 0 }}>
          Sign in, deposit USDC and see the odds before every trade. It takes under a minute, and you sign every transaction yourself.
        </p>
        <div className={s.ctas} style={{ justifyContent: "flex-start" }}>
          <Link href="/trade/SOL" className="btn btn-primary btn-lg sheen">
            Start trading <Icon name="arrow" size={17} className="arrow" />
          </Link>
          <Link href="/app" className="btn btn-lg">
            Open the app <Icon name="arrow" size={17} className="arrow" />
          </Link>
        </div>
      </div>
      <div className={`${s.ctaArt} reveal-right`}>
        <span className={s.spark} style={{ left: "-16%", top: "86%" }} />
        <Suspense fallback={<div className={s.ctaPanel} style={{ minHeight: 300 }} />}>
          <CtaPanel />
        </Suspense>
      </div>
    </section>
  );
}

async function CtaPanel() {
  const now = await requestNow();
  const { home } = await getLanding(now);
  const rows = home.atRisk.slice(0, 5);
  return (
    <div className={s.ctaPanel}>
      <div className="panel-head">
        <strong style={{ fontWeight: 500 }}>Most at risk, live</strong>
        <span className="tiny faint">liq odds at 20x into each market&apos;s next event</span>
      </div>
      {rows.length ? (
        <ul className={s.ctaRows}>
          {rows.map((a) => (
            <li key={a.row.symbol}>
              <span className={s.ctaPos}>
                <MarketLogo symbol={a.row.symbol} uri={a.row.logoUri} color={a.row.color} size={18} />
                <strong>{a.row.symbol}</strong>
              </span>
              <span className="small faint">{a.event.title}</span>
              <span className={`num ${s.ctaP}`} data-band-text={band(a.odds20)}>
                {fmtProb(a.odds20)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small faint">Phoenix did not answer just now; the list comes back as soon as it does.</p>
      )}
    </div>
  );
}

async function CtaTag() {
  const now = await requestNow();
  const { home } = await getLanding(now);
  const h = home.heroes[0];
  return (
    <span className="eyebrow">
      {h ? (
        <>
          {h.row.short} in&nbsp;
          <Countdown to={iso(h.row.at)} serverNow={now} className="num" />
        </>
      ) : (
        "Get started"
      )}
    </span>
  );
}

/* ---------- Footer ---------- */

export function LandingFooter() {
  const cols = [
    { h: "Trade", l: [["Terminal", "/trade/SOL"], ["Markets", "/markets"], ["Portfolio", "/portfolio"]] },
    { h: "Events", l: [["Calendar", "/events"], ["Liquidation board", "/board"], ["Alerts", "/alerts"]] },
    { h: "Proof", l: [["Proof", "/proof"], ["Receipts", "/receipts"], ["Accuracy", "/calibration"], ["API", "/api/v1/events"]] },
    { h: "Project", l: [["How it works", "/how-it-works"], ["About", "/about"], ["GitHub", REPO], ["Docs", `${REPO}/tree/main/docs`], ["Terms", "/terms"]] },
  ] as const;
  return (
    <footer className={`page ${s.foot}`}>
      <div className={s.footTop}>
        <div className={s.footBrand}>
          <Wordmark size={30} />
          <p className={s.footLine}>{HEADLINE}</p>
        </div>
        <nav className={s.footCols} aria-label="Footer">
          {cols.map((c) => (
            <div key={c.h}>
              <span className={s.footHead}>{c.h}</span>
              <ul>
                {c.l.map(([label, href]) => (
                  <li key={href}>
                    {href.startsWith("http") ? (
                      <a href={href} target="_blank" rel="noreferrer">
                        {label}
                      </a>
                    ) : (
                      <Link href={href} prefetch={false}>
                        {label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <p className={`tiny faint ${s.footLegal}`}>
        Brace Markets is an interface, not a broker or adviser, and nothing here is financial advice. Liq odds are estimates, not guarantees. Leveraged trading can lose your
        entire margin. Phoenix and prediction markets are not available in every country.
      </p>
    </footer>
  );
}
