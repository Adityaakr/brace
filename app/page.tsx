import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { SignInButton } from "./_components/auth/SignInButton";
import { BraceMark, Wordmark } from "./_components/Brand";
import { Spark } from "./_components/charts/Spark";
import { Countdown } from "./_components/Countdown";
import { Icon } from "./_components/Icon";
import { Carousel } from "./_components/landing/Carousel";
import { HeroChart } from "./_components/landing/HeroChart";
import { LeverageExplainer } from "./_components/landing/LeverageExplainer";
import { MarketLogo } from "./_components/markets/MarketLogo";
import { MarketingHeader } from "./_components/SiteHeader";
import { CATEGORY_LABEL, byDay } from "@/lib/calendar";
import { SOURCE_LABEL } from "@/lib/crowd";
import { getCalibration } from "./_lib/data";
import { getMarketDetail, kalshiShown, type MarketRow } from "./_lib/catalog";
import { band, fmtDayEt, fmtEt, fmtMove, fmtPrice, fmtProb, fmtUsdCompact } from "./_lib/format";
import { getLanding, type LandingData } from "./_lib/landing";
import { eventHref, tradeHref } from "./_lib/links";
import { sparks } from "./_lib/spark";
import { requestNow } from "./_lib/time";
import s from "./_components/landing/landing.module.css";

export const metadata: Metadata = {
  title: { absolute: "Brace: trade Solana perps with every event priced in" },
  description:
    "Trade Phoenix perps on Solana (crypto, stocks, FX and commodities) with every scheduled event priced in: the crowd's odds, the typical move, and the odds each release liquidates your position. Self-custody; you sign every trade.",
};

/*
 * The landing page, in the Nebulink template's language (docs/DESIGN-FRAMER.md):
 *   Hero + live dashboard → what Brace is, over real Phoenix data
 *   Ticker               → every market, live
 *   Problem              → why events matter, with sourced numbers and live odds
 *   Markets              → the biggest Phoenix perps and their next release
 *   Events               → the week ahead from the calendar
 *   How it works         → calendar, odds, terminal, Neutralize
 *   Liq odds             → a toy on a real market: leverage vs odds
 *   Self-custody         → keys, simulation, what is stored
 *   Data sources         → where every number comes from
 *   Who it's for, Proof, Roadmap, FAQ, final CTA, footer
 * Every number is live data, live model output, or a sourced figure with its link.
 * Nothing on this page is a demo.
 */
export default function Landing() {
  return (
    <div data-marketing="" className={s.root}>
      <MarketingHeader />
      <Hero />
      <Suspense fallback={<div className={s.tickerWrap} style={{ minHeight: 56 }} />}>
        <LiveSections />
      </Suspense>
      <Security />
      <Sources />
      <Who />
      <Proof />
      <Roadmap />
      <Faq />
      <FinalCta />
      <LandingFooter />
    </div>
  );
}

/* ---------- Section head: tag, title, subtitle, centred ---------- */

function Head({ id, tag, title, sub }: { id: string; tag: string; title: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className={`${s.head} reveal`}>
      <span className="eyebrow" data-center="">
        {tag}
      </span>
      <h2 id={id} className={s.h2}>
        {title}
      </h2>
      {sub ? <p className={s.sub}>{sub}</p> : null}
    </div>
  );
}

const iso = (t: number) => new Date(t).toISOString();

/* ---------- Hero ---------- */

function Hero() {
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
        <h1 id="hero-h" className={`${s.h1} rise-text`}>
          <span className="sr-only">Brace: </span>
          Trade Perps With Every Event Priced In
        </h1>
        <p className={`${s.heroSub} rise-text`}>
          Crypto, stocks, FX and commodities on Phoenix, Solana&apos;s fastest perps venue. Brace puts the Fed, CPI, earnings and unlocks on one calendar,
          shows what the crowd expects, and tells you the odds each release liquidates your position before you trade.
        </p>
        <div className={`${s.ctas} rise rise-4`}>
          <Link href="/trade/SOL" className="btn btn-primary btn-lg">
            Start trading <Icon name="arrow" size={17} className="arrow" />
          </Link>
          <Link href="/app" className="btn btn-lg">
            Explore the markets <Icon name="arrow" size={17} className="arrow" />
          </Link>
        </div>
        <ul className={`${s.trust} rise rise-4`}>
          <li>Sign in with email, Google or X</li>
          <li>Your keys, your wallet</li>
          <li>Every transaction simulated before you sign</li>
        </ul>
      </div>
      <div className={`page ${s.dashWrap}`}>
        <div className={s.dashLine} aria-hidden="true">
          <span className={s.dashGlowL} />
          <span className={s.dashGlowR} />
        </div>
        <Dashboard />
      </div>
    </section>
  );
}

function HeroTag({ children }: { children?: React.ReactNode }) {
  return (
    <span className={`${s.tag} rise`}>
      <span className={s.tagChip}>
        <span className="live-dot" aria-hidden="true" /> Live
      </span>
      <span className={s.tagText}>{children ?? "Phoenix perps · Solana"}</span>
    </span>
  );
}

async function NextEventTag() {
  const now = await requestNow();
  const { home } = await getLanding(now);
  const h = home.heroes[0];
  if (!h) return <HeroTag />;
  return (
    <Link href={h.href} className={s.tagLink}>
      <HeroTag>
        {h.row.title} in <Countdown to={iso(h.row.at)} serverNow={now} />
      </HeroTag>
    </Link>
  );
}

/** The template's dashboard, as Brace: live tiles, SOL's chart with releases marked, the next events and the markets they put at risk. */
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
            <span className={`num ${s.tileValue}`}>{r.mark !== null ? fmtPrice(r.mark) : "—"}</span>
            <span className={s.tileLabel}>
              {r.symbol}
              {r.change24h !== null ? <span className={`num ${r.change24h >= 0 ? "up" : "down"}`}> {fmtMove(r.change24h, 2)}</span> : null}
            </span>
          </span>
        </Link>
      ))}
      <Link href="/markets" className={`${s.tile} ${s.tileTotal}`}>
        <span className={s.tileLabel}>Open interest</span>
        <span className={`num ${s.tileValue}`}>{fmtUsdCompact(oi)}</span>
        <span className={s.tileLabel}>{home.markets.length} markets</span>
      </Link>
    </div>
  );
}

async function ChartCard() {
  const now = await requestNow();
  const d = await getMarketDetail("SOL", now);
  return (
    <>
      <div className={s.chartHead}>
        <div className={s.chartTitle}>
          <span className={s.chartLabel}>SOL-PERP · hourly mark, releases marked</span>
          <span className={`num ${s.chartPrice}`}>{d?.row.mark != null ? fmtPrice(d.row.mark) : "—"}</span>
        </div>
        <Link href="/trade/SOL" className="btn btn-sm">
          Trade SOL
        </Link>
      </div>
      {d?.bars ? <HeroChart bars={d.bars} events={d.events} /> : <p className="small faint">Phoenix chart data did not answer just now.</p>}
    </>
  );
}

async function DashSide() {
  const now = await requestNow();
  const { home } = await getLanding(now);
  const next = home.calendar.filter((r) => r.at > now - 30 * 60_000 && r.impact !== "low").slice(0, 4);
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
                    {fmtDayEt(iso(r.at))} · {r.timeKnown ? fmtEt(iso(r.at)) : "time TBA"}
                  </span>
                </span>
                <span className={s.historyVal}>
                  <span className="imp" data-imp={r.impact} aria-label={`${r.impact} impact`}>
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className={s.status}>{CATEGORY_LABEL[r.category]}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <div className={s.history}>
        <span className={s.historyHead}>
          Most at risk into the next release <Icon name="arrow" size={18} />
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

/* ---------- Everything that reads the live data once ---------- */

async function LiveSections() {
  const now = await requestNow();
  const data = await getLanding(now);
  return (
    <>
      <Ticker data={data} />
      <Problem data={data} />
      <Markets data={data} />
      <Week data={data} now={now} />
      <How data={data} />
      <Odds data={data} />
    </>
  );
}

/* ---------- Ticker ---------- */

function Ticker({ data }: { data: LandingData }) {
  const items = [...data.home.markets].sort((a, b) => b.oiUsd - a.oiUsd).slice(0, 18);
  const crowd = data.home.crowdTicker.slice(0, 6);
  const row = (
    <>
      {items.map((r) => (
        <Link key={r.symbol} href={tradeHref(r.symbol)} className={s.tick}>
          <MarketLogo symbol={r.symbol} uri={r.logoUri} color={r.color} size={16} />
          <strong>{r.symbol}</strong>
          <span className="num">{r.mark !== null ? fmtPrice(r.mark) : "—"}</span>
          {r.change24h !== null ? <span className={`num ${r.change24h >= 0 ? "up" : "down"}`}>{fmtMove(r.change24h, 2)}</span> : null}
        </Link>
      ))}
      {crowd.map((c) => (
        <a key={c.key} href={c.url} className={s.tick} target="_blank" rel="noreferrer">
          <strong>{c.title}</strong>
          <span className="num">{c.headline}</span>
          <span className="faint">{c.source}</span>
        </a>
      ))}
    </>
  );
  return (
    <div className={s.tickerWrap} aria-label="Live marks and crowd odds">
      <div className={s.ticker}>
        <div className={s.tickerTrack}>
          {row}
          <span aria-hidden="true" className={s.tickerDup}>
            {row}
          </span>
        </div>
      </div>
    </div>
  );
}

/* ---------- Problem ---------- */

const PROBLEM = [
  {
    value: "$200M",
    title: "Liquidated in five minutes",
    body: "Leveraged longs wiped within five minutes of October's CPI print on November 10. Other tallies say $170M to $178M.",
    source: { label: "BeInCrypto via Mitrade", href: "https://www.mitrade.com/insights/news/live-news/article-3-2245918-20261110" },
  },
  {
    value: "$716M",
    title: "In the 24 hours around one print",
    body: "Crypto futures liquidated around the same CPI release, $589M of it longs. The trading screen showed a liquidation price and nothing else.",
    source: {
      label: "Coinglass via TMGM",
      href: "https://www.tmgm.com/en/analysis/market-news/article/bitcoin-crypto-market-fall-as-hot-us-inflation-triggers-700-million-in-liquidations-202611102102",
    },
  },
  {
    value: "$1.11B",
    title: "Lost by retail on one venue",
    body: "Front-end traders on Hyperliquid lost $1.11B: $725M in fees and $226M to liquidations.",
    source: { label: "Jia, Moallemi, Wang and Zeng, AFT 2026", href: "https://drops.dagstuhl.de/entities/document/10.4230/LIPIcs.AFT.2026.36" },
  },
  {
    value: "~$150B",
    title: "Forced out in 2025",
    body: "Of forced liquidations across crypto derivatives in a single year, much of it bunched around scheduled moments.",
    source: { label: "CoinGlass, 2025 tally", href: "https://www.coinglass.com/LiquidationData" },
  },
];

function Problem({ data }: { data: LandingData }) {
  const L = data.ladder;
  const r = L ? (L.rungs.find((q) => q.leverage >= 20) ?? L.rungs.at(-1)!) : null;
  return (
    <section id="problem" className={`page ${s.section}`} aria-labelledby="problem-h">
      <Head
        id="problem-h"
        tag="Why events matter"
        title="Liquidations Bunch Up Around Releases"
        sub="A trading screen shows where you get liquidated. It doesn't say how likely that is before Wednesday at 2pm. Prediction markets already price the release; Brace puts that next to your position."
      />
      <div className={`${s.bento} reveal`}>
        <BentoCard item={PROBLEM[0]!} narrow>
          {L && r ? (
            <div className={s.flow}>
              <span className={s.flowCard} style={{ left: "8%", top: "16%" }}>
                <span className={s.flowLabel}>Quiet day</span>
                <span className={`num ${s.flowVal}`}>{fmtProb(r.long.quiet)}</span>
                <span className={s.flowPill} data-tone="calm">
                  <i /> {L.symbol} {r.leverage}x long
                </span>
              </span>
              <span className={s.flowCard} style={{ right: "6%", top: "15%" }}>
                <span className={s.flowLabel}>Liq level</span>
                <span className={`num ${s.flowVal}`}>−{(r.distance.long * 100).toFixed(1)}%</span>
                <span className={s.flowPill} data-tone="calm">
                  <i /> from mark
                </span>
              </span>
              <span className={`${s.flowCard} ${s.flowHot}`} style={{ left: "34%", top: "52%" }}>
                <span className={s.flowLabel}>{L.event.short}</span>
                <span className={`num ${s.flowVal}`}>{fmtProb(r.long.event)}</span>
                <span className={s.flowPill} data-tone="hot">
                  <i /> through the release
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
          {L && r ? (
            <div className={s.compare}>
              <span className="tiny faint">
                Live: {L.symbol} long at {r.leverage}x, same 90 minutes
              </span>
              <CompareRow label="A quiet afternoon" p={r.long.quiet} />
              <CompareRow label={`Through ${L.event.short}`} p={r.long.event} strong />
              <span className="tiny faint">Modeled by Brace from {L.symbol}&apos;s volatility and past moves on this release.</span>
            </div>
          ) : null}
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
                <BraceMark size={40} />
              </span>
            </span>
          </div>
        </BentoCard>
      </div>
    </section>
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
          {item.body}{" "}
          <a href={item.source.href} className={s.source} target="_blank" rel="noopener noreferrer">
            {item.source.label}
          </a>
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

async function Markets({ data }: { data: LandingData }) {
  const rows = [...data.home.markets].sort((a, b) => b.oiUsd - a.oiUsd).slice(0, 8);
  const pts = await sparks(rows.map((r) => r.symbol)).catch(() => ({}) as Record<string, number[]>);
  const by = (k: MarketRow["assetClass"]) => data.home.markets.filter((r) => r.assetClass === k).length;
  const chips = [
    `${data.home.markets.length} perps`,
    `${by("crypto")} crypto`,
    `${by("equities")} stocks`,
    `${by("fx")} FX`,
    `${by("commodities")} commodities`,
    `${data.home.calendar.length} events in the next 8 days`,
  ];
  return (
    <section id="markets" className={`page ${s.section}`} aria-labelledby="markets-h">
      <Head
        id="markets-h"
        tag="Markets"
        title="Every Phoenix Perp, With Its Next Release"
        sub="Crypto, US stocks, FX and commodities, up to 100x. Each market shows the next release that moves it and the highest leverage that stays under 1% liquidation odds through it."
      />
      <ul className={`${s.chips} reveal`}>
        {chips.map((c) => (
          <li key={c} className="num">
            {c}
          </li>
        ))}
      </ul>
      <div className={`${s.mktGrid} reveal`}>
        {rows.map((r) => {
          const safe = r.eventRisk ? Math.min(r.eventRisk.safeLeverage.long, r.eventRisk.safeLeverage.short) : null;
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
                <span className="tiny faint">{r.nextEvent ? `Next: ${r.nextEvent.title}` : "No release in range"}</span>
                <span className="tiny num">{safe ? `safe ${Math.floor(safe)}x` : `${r.maxLeverage}x max`}</span>
              </span>
            </Link>
          );
        })}
      </div>
      <div className={`${s.center} reveal`}>
        <Link href="/markets" className="btn btn-lg">
          See all {data.home.markets.length} markets <Icon name="arrow" size={17} className="arrow" />
        </Link>
      </div>
    </section>
  );
}

/* ---------- The week ahead ---------- */

function Week({ data, now }: { data: LandingData; now: number }) {
  const rows = data.home.calendar.filter((r) => r.at >= now - 6 * 3600_000 && r.at < now + 7 * 86_400_000);
  const days = byDay(rows).slice(0, 7);
  return (
    <section id="events" className={`page ${s.section}`} aria-labelledby="events-h">
      <Head
        id="events-h"
        tag="Events"
        title="One Calendar For Everything That Moves Price"
        sub="Jobs, CPI and the Fed; central banks abroad; earnings on every stock perp; token unlocks, options expiries and games. Each event shows its impact and the markets it moves."
      />
      <div className={`${s.week} reveal`}>
        {days.map((d) => (
          <div key={d.day} className={s.weekDay}>
            <span className={s.weekHead}>{fmtDayEt(`${d.day}T17:00:00Z`)}</span>
            <ul>
              {d.rows.slice(0, 4).map((r) => (
                <li key={r.id}>
                  <Link href={eventHref(r)}>
                    <span className="imp" data-imp={r.impact} aria-label={`${r.impact} impact`}>
                      <i />
                      <i />
                      <i />
                    </span>
                    <span className={s.weekTitle}>{r.short}</span>
                    <span className="tiny faint num">{r.timeKnown ? fmtEt(iso(r.at)) : ""}</span>
                  </Link>
                </li>
              ))}
              {d.rows.length > 4 ? <li className="tiny faint">+{d.rows.length - 4} more</li> : null}
            </ul>
          </div>
        ))}
      </div>
      <div className={`${s.center} reveal`}>
        <Link href="/events" className="btn btn-lg">
          Open the full calendar <Icon name="arrow" size={17} className="arrow" />
        </Link>
      </div>
    </section>
  );
}

/* ---------- How it works ---------- */

function How({ data }: { data: LandingData }) {
  const h = data.home.heroes[0];
  const L = data.ladder;
  const hi = L ? (L.rungs.find((q) => q.leverage >= 20) ?? L.rungs.at(-1)!) : null;
  const lo = L ? (L.rungs.find((q) => q.leverage >= 5) ?? L.rungs[0]!) : null;
  return (
    <section id="how" className={`page ${s.section}`} aria-labelledby="how-h">
      <Head
        id="how-h"
        tag="How it works"
        title={
          <>
            See The Event. Know The Odds. <br className={s.br} />
            Trade Or Take Risk Off.
          </>
        }
        sub="Four steps, one place. No spreadsheet of release times, no guessing what a print does to 20x."
      />
      <div className={s.rows}>
        <div className={s.stripes} aria-hidden="true" />
        <div className={s.rowItem}>
          <div className={`${s.rowText} reveal-left`}>
            <span className={s.step}>1</span>
            <h3 className={s.h4}>See What Moves Next</h3>
            <p>Every scheduled release, with a countdown, its impact, the crowd&apos;s odds where a prediction market prices it, and the Phoenix markets it moves.</p>
            <Link href="/events" className={s.more}>
              Open the calendar <Icon name="arrow" size={16} />
            </Link>
          </div>
          <div className={`${s.rowArt} reveal-right`}>
            <span className={s.rowGlow} />
            <div className={s.glass}>
              <span className={s.glassTitle}>{h ? h.row.title : "Next events"}</span>
              {h?.crowd ? (
                <ul className={s.alerts}>
                  {[...h.crowd.outcomes]
                    .filter((o) => !o.settled)
                    .sort((a, b) => b.prob - a.prob)
                    .slice(0, 4)
                    .map((o, i) => (
                      <li key={o.label} style={{ opacity: 1 - i * 0.18 }}>
                        <span className={s.historyText}>
                          <span className={s.alertTitle}>{o.label}</span>
                          <span className="tiny faint">{SOURCE_LABEL[h.crowd!.source]}</span>
                        </span>
                        <span className={s.historyVal}>
                          <span className="num">{Math.round(o.prob * 100)}%</span>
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
            <span className={s.step}>2</span>
            <h3 className={s.h4}>Know Your Liquidation Odds</h3>
            <p>
              For every market and every position: the modeled chance price touches your liquidation level in the 90 minutes around the release, next to the same
              window on a quiet day.
            </p>
            <a href="#odds" className={s.more}>
              Try it on {L?.symbol ?? "a market"} <Icon name="arrow" size={16} />
            </a>
          </div>
          <div className={`${s.rowArt} reveal-left`}>
            <div className={s.phone}>
              <span className={s.phoneNotch} />
              <div className={s.phoneHead}>
                <span>Liq odds at 20x</span>
                <span className="tiny faint">into each market&apos;s next release</span>
              </div>
              <ul className={s.phoneRows}>
                {data.home.atRisk.slice(0, 4).map((a) => {
                  const max = Math.max(...data.home.atRisk.slice(0, 4).map((q) => q.odds20), 0.0001);
                  return (
                    <li key={a.row.symbol}>
                      <span className={s.phoneSym}>{a.row.symbol}</span>
                      <span className={s.phoneBar}>
                        <span style={{ width: `${Math.max(4, (a.odds20 / max) * 100)}%` }} data-band={band(a.odds20)} />
                      </span>
                      <span className="num" data-band-text={band(a.odds20)}>
                        {fmtProb(a.odds20)}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <span className={s.phoneTip}>
                <i /> live, worst side
              </span>
            </div>
          </div>
        </div>
        <div className={s.rowItem}>
          <div className={`${s.rowText} reveal-left`}>
            <span className={s.step}>3</span>
            <h3 className={s.h4}>Trade In A Real Terminal</h3>
            <p>
              Live chart with releases on the time axis, streaming order book and trades, market, limit and stop orders, and a ticket that shows your liquidation odds
              through the next release before you place it.
            </p>
            <Link href="/trade/SOL" className={s.more}>
              Open the terminal <Icon name="arrow" size={16} />
            </Link>
          </div>
          <div className={`${s.rowArt} reveal-right`}>
            <span className={`${s.rowGlow} ${s.rowGlowTl}`} />
            <Link href="/trade/SOL" className={s.shot}>
              <Image src="/landing/terminal.jpg" alt="The Brace trade terminal on SOL-PERP: chart with the next release marked, order book and order ticket" width={1440} height={788} sizes="(min-width: 1100px) 640px, 92vw" />
            </Link>
          </div>
        </div>
        <div className={`${s.rowItem} ${s.rowFlip}`}>
          <div className={`${s.rowText} reveal-right`}>
            <span className={s.step}>4</span>
            <h3 className={s.h4}>Take Risk Off In One Tap</h3>
            <p>
              Neutralize any position before a release: Timeout cuts leverage for the window and restores it after, Hedge and Floor buy the outcome that pays if the
              print goes against you. Each shows its cost and your odds afterwards.
            </p>
            <Link href="/portfolio" className={s.more}>
              From your portfolio <Icon name="arrow" size={16} />
            </Link>
          </div>
          <div className={`${s.rowArt} reveal-left`}>
            <div className={`${s.glass} ${s.ticket}`}>
              <label className={s.tField}>
                <span>Play</span>
                <span className={s.tInput}>
                  Timeout · {L?.symbol ?? "SOL"} long <Icon name="bolt" size={16} />
                </span>
              </label>
              <label className={s.tField}>
                <span>Leverage through {L?.event.short ?? "the release"}</span>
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
              <span className={s.tBtn}>
                Review and sign <Icon name="bolt" size={18} />
              </span>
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
    </section>
  );
}

/* ---------- Liq odds, interactive ---------- */

function Odds({ data }: { data: LandingData }) {
  const L = data.ladder;
  if (!L) return null;
  return (
    <section id="odds" className={`page ${s.section}`} aria-labelledby="odds-h">
      <Head
        id="odds-h"
        tag="Liq odds, explained"
        title="Move The Slider. Watch The Risk."
        sub={
          <>
            Live on {L.symbol} through {L.event.title}. Higher leverage puts your liquidation level closer to the mark; a release makes a big move more likely in a
            short window. Brace multiplies the two into one number.
          </>
        }
      />
      <div className={`${s.oddsGrid} reveal`}>
        <LeverageExplainer ladder={L} />
        <ol className={s.oddsSteps}>
          <li>
            <strong>Distance.</strong> Your margin and Phoenix&apos;s maintenance rate set how far price can move before you&apos;re liquidated. At 20x that is
            about 4%; at 50x, under 2%.
          </li>
          <li>
            <strong>Volatility.</strong> How much {L.symbol} moves in 90 ordinary minutes, from its own recent history.
          </li>
          <li>
            <strong>The release.</strong> A jump at the release minute, sized from how this kind of release has moved {L.symbol} before.
          </li>
          <li>
            <strong>Checked after.</strong> Brace freezes its quotes before each release and publishes how they scored on the{" "}
            <Link href="/receipts" className="link">
              receipts
            </Link>
            .
          </li>
        </ol>
      </div>
    </section>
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
    b: "Trades go straight to Phoenix's on-chain order book. Brace is the interface, not a broker or custodian; your account is yours on-chain.",
    i: "M4.5 19.5h15M7 15.5h10M9.5 11.5h5M12 4.5v7",
  },
  {
    t: "Nothing to leak",
    b: "No user database. Brace remembers your public wallet address in a cookie, and alert channels only if you turn alerts on.",
    i: "M7 10.5V8a5 5 0 0 1 10 0v2.5M5.5 10.5h13v9h-13z",
  },
];

function Security() {
  return (
    <section id="security" className={`page ${s.section}`} aria-labelledby="sec-h">
      <Head id="sec-h" tag="Self-custody" title="Your Wallet. Your Signature." sub="Trading on Brace works like using your own wallet, because it is your own wallet." />
      <div className={s.secGrid}>
        {SECURITY.map((x, i) => (
          <article key={x.t} className={`${s.secCard} reveal`} style={{ animationDelay: `${i * 70}ms` }}>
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
      <div className={`${s.center} reveal`}>
        <Link href="/terms#privacy" className={s.more}>
          Read exactly what Brace stores <Icon name="arrow" size={16} />
        </Link>
      </div>
    </section>
  );
}

/* ---------- Data sources ---------- */

function Sources() {
  const groups = [
    { h: "Trading", items: ["Phoenix perps: markets, order book, trades, accounts", "Solana mainnet: balances and transactions"] },
    {
      h: "Crowd odds",
      items: ["Polymarket", "Hyperliquid outcome markets", ...(kalshiShown() ? ["Kalshi"] : [])],
    },
    {
      h: "Calendar",
      items: ["BLS, BEA, Census, ISM, University of Michigan", "Federal Reserve, ECB, Bank of England, Bank of Japan", "Nasdaq / NYSE earnings dates via Phoenix", "DefiLlama unlocks, Deribit expiries, ESPN"],
    },
    { h: "Brace's model", items: ["Volatility from each market's own history", "Release jumps fitted on past releases", "Every quote scored after the fact"] },
  ];
  return (
    <section id="sources" className={`page ${s.section}`} aria-labelledby="src-h">
      <Head id="src-h" tag="Data sources" title="Where Every Number Comes From" sub="Public, named and linked from the page that uses it. When a source is down, Brace says so instead of guessing." />
      <div className={s.srcGrid}>
        {groups.map((g) => (
          <div key={g.h} className={`${s.srcCard} reveal`}>
            <span className={s.srcHead}>{g.h}</span>
            <ul>
              {g.items.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ---------- Who it's for ---------- */

const WHO = [
  { who: "Active Perp Traders", line: "Trade size into the Fed without guessing what it does to 20x", href: "/trade/SOL", cta: "Open the terminal", art: "checker", icon: "M4 19.5h16M6.5 16V11M10.5 16V6M14.5 16v-7M18.5 16V8.5" },
  { who: "New To Leverage", line: "See the risk in plain numbers before your first trade", href: "/app", cta: "Explore the markets", art: "grid", icon: "M12 3.5 4.5 6.5v5c0 4.4 3.2 7.7 7.5 9 4.3-1.3 7.5-4.6 7.5-9v-5L12 3.5Z" },
  { who: "Wallets And Venues", line: "Liq odds and the event calendar as a public JSON API", href: "/api/v1/events", cta: "Read the API", art: "blocks", icon: "M8 7 3.5 12 8 17M16 7l4.5 5-4.5 5M13.5 4.5l-3 15" },
];

function Who() {
  return (
    <section id="who" className={`page ${s.section}`} aria-labelledby="who-h">
      <Head id="who-h" tag="Who it's for" title="Built For Whoever Holds Through The Print" sub="Whether you trade every day, are about to place your first leveraged trade, or run a wallet that wants this number on its own perps tab." />
      <div className={s.whoGrid}>
        {WHO.map((w, i) => (
          <Link key={w.who} href={w.href} className={`${s.whoCard} reveal`} style={{ animationDelay: `${i * 80}ms` }}>
            <span className={s.whoTop}>
              <h3 className={s.h6}>{w.who}</h3>
              <span className={s.whoLine}>{w.line}</span>
            </span>
            <span className={s.whoArt} data-art={w.art}>
              <svg width="76" height="76" viewBox="0 0 24 24" aria-hidden="true" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <defs>
                  <linearGradient id={`who-g-${i}`} x1="0" y1="24" x2="24" y2="0" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#4af9f9" />
                    <stop offset="0.6" stopColor="#4af9f9" />
                    <stop offset="1" stopColor="#ff8b73" />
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

/* ---------- Proof ---------- */

function Proof() {
  return (
    <section id="proof" className={`page ${s.section}`} aria-labelledby="proof-h">
      <Head
        id="proof-h"
        tag="Proof"
        title={
          <>
            Receipts, <br className={s.br} />
            Not Testimonials
          </>
        }
        sub="Every number below was read from Phoenix, the calendar or Brace's own record within the last minute."
      />
      <Suspense fallback={<div className={s.carousel} style={{ minHeight: 377 }} />}>
        <ProofSlides />
      </Suspense>
    </section>
  );
}

async function ProofSlides() {
  const now = await requestNow();
  const [{ home }, cal] = await Promise.all([getLanding(now), getCalibration()]);
  const oi = home.markets.reduce((a, r) => a + r.oiUsd, 0);
  const vol = home.markets.reduce((a, r) => a + r.volume24hUsd, 0);
  const top = home.atRisk[0];
  const hero = home.heroes[0];
  const settled = cal.data.events.filter((e) => e.state === "settled").length;
  const lead = hero?.crowd ? [...hero.crowd.outcomes].filter((o) => !o.settled).sort((a, b) => b.prob - a.prob)[0] : undefined;
  return (
    <Carousel label="Live proof">
      <Slide
        href="/markets"
        quote={`${fmtUsdCompact(oi)} of open interest and ${fmtUsdCompact(vol)} traded in 24 hours across ${home.markets.length} Phoenix markets, each with its next release priced.`}
        who="Phoenix Perps"
        role="Phoenix public API, refreshed every 15 s"
        icon="markets"
      />
      {top ? (
        <Slide
          href={tradeHref(top.row.symbol)}
          quote={`${top.row.symbol} carries ${fmtProb(top.odds20)} liquidation odds at 20x through ${top.event.title}, with ${fmtUsdCompact(top.row.oiUsd)} open on it. Safe leverage through it: ${Math.floor(top.safe)}x.`}
          who="Most At Risk"
          role="Brace's model on live Phoenix data"
          icon="board"
        />
      ) : null}
      {hero && lead && hero.crowd ? (
        <Slide
          href={hero.href}
          quote={`${Math.round(lead.prob * 100)}% for ${lead.label} at ${hero.row.title}. ${hero.marketsMoved} Phoenix markets with ${fmtUsdCompact(hero.oiMoved)} of open interest move with it.`}
          who="The Crowd"
          role={`${SOURCE_LABEL[hero.crowd.source]}, live`}
          icon="target"
        />
      ) : null}
      <Slide
        href="/calibration"
        quote={
          cal.data.totalPositions
            ? `${cal.data.totalPositions.toLocaleString("en-US")} positions scored against the real price path across ${settled} releases. Quoted before, checked after, all public.`
            : "Before each release Brace freezes the odds of every open Phoenix position; after it, the real price path decides which levels were touched. Every receipt is public."
        }
        who="Track Record"
        role="Receipts and calibration, public"
        icon="receipt"
      />
    </Carousel>
  );
}

function Slide({ href, quote, who, role, icon }: { href: string; quote: string; who: string; role: string; icon: "board" | "markets" | "target" | "calendar" | "receipt" }) {
  return (
    <Link href={href} className={s.slideCard}>
      <span className={`${s.h6} ${s.quote}`}>&ldquo;{quote}&rdquo;</span>
      <span className={s.author}>
        <span className={s.avatar}>
          <Icon name={icon} size={28} />
        </span>
        <span className="stack" style={{ "--gap": "2px" } as React.CSSProperties}>
          <span className={s.authorName}>{who}</span>
          <span className="muted">{role}</span>
        </span>
      </span>
    </Link>
  );
}

/* ---------- Roadmap ---------- */

const ROADMAP = [
  {
    when: "Live now",
    items: ["Trade terminal for every Phoenix perp", "Event calendar with crowd odds", "Liquidation odds on every market and position", "Portfolio, deposits and withdrawals", "Receipts and the accuracy record"],
  },
  { when: "Next", items: ["Timeout plays on mainnet", "Hedge and Floor tickets with live quotes", "A receipt after every major release"] },
  { when: "Later", items: ["More venues beyond Phoenix", "Custom alert rules", "Liq odds embedded in wallets"] },
];

function Roadmap() {
  return (
    <section id="roadmap" className={`page ${s.section}`} aria-labelledby="road-h">
      <Head id="road-h" tag="Roadmap" title="What's Live, What's Next" sub="Built in public: every change is in the repository." />
      <div className={s.road}>
        {ROADMAP.map((r, i) => (
          <div key={r.when} className={`${s.roadCol} reveal`} data-live={i === 0 ? "" : undefined}>
            <span className={s.roadWhen}>{r.when}</span>
            <ul>
              {r.items.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ---------- FAQ ---------- */

const FAQ = [
  {
    q: "What is Brace?",
    a: "A place to trade Phoenix perpetual futures on Solana (crypto, stocks, FX and commodities) with every scheduled event that moves them on one calendar, and the odds each event liquidates your position.",
  },
  {
    q: "How do I start?",
    a: "Press Sign in and use email, Google or X; Privy creates a Solana wallet for you in seconds. Or connect Phantom, Solflare or Backpack. Deposit USDC from your Portfolio and trade from the terminal.",
  },
  {
    q: "Does Brace hold my funds?",
    a: "No. Your funds sit in your own Phoenix account on Solana. Brace builds each transaction, simulates it, shows you what it does, and you sign it in your wallet.",
  },
  {
    q: "What are liquidation odds?",
    a: "The modeled chance that price touches your liquidation level in the 90 minutes around a release, from the market's volatility plus a jump sized on how that release has moved it before. They are estimates, not promises, and they're checked publicly after each release.",
  },
  {
    q: "Where do the crowd odds come from?",
    a: "Public prediction markets: Polymarket and Hyperliquid's outcome markets, shown with their source and a link. Brace doesn't make them up or adjust them.",
  },
  {
    q: "What does it cost?",
    a: "Brace is free to use. You pay Phoenix's trading fees and Solana network fees, both shown before you sign.",
  },
  {
    q: "Can I look at a wallet without signing in?",
    a: "Yes. Every market, event and the board is public, and any Phoenix wallet can be opened read-only from the Portfolio page.",
  },
];

function Faq() {
  return (
    <section id="faq" className={`page ${s.section}`} aria-labelledby="faq-h">
      <Head id="faq-h" tag="FAQ" title="Questions, Answered" sub="Short answers. The long ones are in the docs and on the terms page." />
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

function FinalCta() {
  return (
    <section className={`page ${s.section} ${s.ctaSection}`} aria-labelledby="cta-h">
      <div className={`${s.ctaText} reveal-left`}>
        <Suspense fallback={<span className="eyebrow">Get started</span>}>
          <CtaTag />
        </Suspense>
        <h2 id="cta-h" className={s.h3}>
          Trade The Next Release With Your Eyes Open
        </h2>
        <p className={s.sub} style={{ textAlign: "left", marginInline: 0 }}>
          Sign in, deposit USDC, and see the odds before every trade. It takes under a minute, and you sign every transaction yourself.
        </p>
        <div className={s.ctas} style={{ justifyContent: "flex-start" }}>
          <SignInButton label="Sign in" size="lg" />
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
        <span className="tiny faint">liq odds at 20x</span>
      </div>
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

function LandingFooter() {
  const cols = [
    { h: "Trade", l: [["Terminal", "/trade/SOL"], ["Markets", "/markets"], ["Portfolio", "/portfolio"]] },
    { h: "Events", l: [["Calendar", "/events"], ["Liquidation board", "/board"], ["Alerts", "/alerts"]] },
    { h: "Proof", l: [["Receipts", "/receipts"], ["Accuracy", "/calibration"], ["API", "/api/v1/events"]] },
    { h: "Brace", l: [["Terms", "/terms"], ["Privacy", "/terms#privacy"], ["Source", "https://github.com/Adityaakr/brace"]] },
  ] as const;
  return (
    <footer className={`page ${s.foot}`}>
      <div className={s.footTop}>
        <div className={s.footBrand}>
          <Wordmark size={28} />
          <p className="small muted">Phoenix perps on Solana, with every event priced in.</p>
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
        Liquidation odds are modeled estimates, not advice. Leveraged trading can lose more than your margin. Brace is an interface to Phoenix and never holds your
        keys or funds.
      </p>
    </footer>
  );
}
