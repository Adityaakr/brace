import Link from "next/link";
import { Suspense } from "react";
import { AddressForm } from "./_components/address-form";
import { BraceMark, Wordmark } from "./_components/Brand";
import { Countdown } from "./_components/Countdown";
import { Icon } from "./_components/Icon";
import { Carousel } from "./_components/landing/Carousel";
import { HeroChart } from "./_components/landing/HeroChart";
import { MarketLogo } from "./_components/markets/MarketLogo";
import { ModeledBadge } from "./_components/Odds";
import { MarketingHeader } from "./_components/SiteHeader";
import { getFedOdds, getMarketDetail, getMarketsView, kalshiShown, type MarketRow } from "./_lib/catalog";
import { demoView, getBoard, getCalibration, getUpcoming } from "./_lib/data";
import { band, fmtDayEt, fmtEt, fmtLev, fmtLiqMove, fmtMove, fmtMultiple, fmtPrice, fmtProb, fmtUsdCompact } from "./_lib/format";
import { requestNow } from "./_lib/time";
import s from "./_components/landing/landing.module.css";

/*
 * The landing page follows the Nebulink template section for section
 * (docs/DESIGN-FRAMER.md), with Brace's argument in its slots:
 *   Hero + dashboard   → the hook, over a live dashboard (Phoenix marks, the slate, the demo book)
 *   Features bento     → the problem, with sourced numbers
 *   Infrastructure     → how it works: slate, odds, one button
 *   Benefits           → who it's for
 *   Integration portal → coverage
 *   Pricing            → the three Neutralize plays, priced
 *   FAQ                → how the number is built and checked
 *   Testimonials       → proof: live board and receipts, not quotes
 *   CTA                → check your book
 * Every figure is live data, the demo book's model output, or a sourced number with its link.
 */

export default function Home() {
  return (
    <div data-marketing="" className={s.root}>
      <MarketingHeader />
      <Hero />
      <Problem />
      <How />
      <Who />
      <Coverage />
      <Plays />
      <Faq />
      <Proof />
      <FinalCta />
    </div>
  );
}

/* ---------- Section head: tag, title, subtitle, centred ---------- */

function Head({ id, tag, title, sub, h = "h2" }: { id: string; tag: string; title: React.ReactNode; sub?: React.ReactNode; h?: "h1" | "h2" }) {
  const H = h;
  return (
    <div className={`${s.head} reveal`}>
      <span className="eyebrow" data-center="">
        {tag}
      </span>
      <H id={id} className={s.h2}>
        {title}
      </H>
      {sub ? <p className={s.sub}>{sub}</p> : null}
    </div>
  );
}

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
        <h1 id="hero-h" className={`${s.h1} rise rise-2`}>
          <span className="sr-only">Brace: </span>
          Know Your Liquidation Odds Before The Print
        </h1>
        <p className={`${s.heroSub} rise rise-3`}>
          The jobs report, the Fed and CPI move leveraged perps in minutes. Brace prices the odds each one liquidates every position you hold, and gives
          you one button to take that risk off.
        </p>
        <div className={`${s.ctas} rise rise-4`}>
          <Link href="/w/demo" className="btn btn-primary btn-lg">
            Open the demo book <Icon name="arrow" size={17} className="arrow" />
          </Link>
          <Link href="/today" className="btn btn-lg">
            Open the app <Icon name="arrow" size={17} className="arrow" />
          </Link>
        </div>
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
  const [next] = await getUpcoming(now);
  if (!next) return <HeroTag />;
  return (
    <Link href={`/e/${next.slug}`} className={s.tagLink}>
      <HeroTag>
        {next.title} in <Countdown to={next.at} serverNow={now} />
      </HeroTag>
    </Link>
  );
}

/**
 * The template's dashboard, as Brace: live Phoenix tiles, SOL's daily candles
 * with releases marked, the wallet checker in the swap widget's place, and the
 * slate in the transaction list's place. It fades out at the bottom like the original.
 */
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
        <div className={s.checker}>
          <span className={s.checkerLabel}>Check any wallet</span>
          <p className={s.checkerText}>Paste a Phoenix owner wallet: liq odds for every position through every print. Read-only.</p>
          <AddressForm compact />
        </div>
        <div className={s.history}>
          <span className={s.historyHead}>
            Next prints <Icon name="arrow" size={18} />
          </span>
          <Suspense fallback={<div style={{ minHeight: 210 }} />}>
            <NextPrints />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

async function Tiles() {
  const now = await requestNow();
  const view = await getMarketsView(now);
  const pick = ["SOL", "BTC", "ETH"].map((sym) => view.rows.find((r) => r.symbol === sym)).filter((r): r is MarketRow => !!r);
  return (
    <div className={s.tiles}>
      {pick.map((r) => (
        <Link key={r.symbol} href={`/markets/${r.symbol}`} className={s.tile}>
          <span className={s.tileIcon}>
            <MarketLogo symbol={r.symbol} uri={r.logoUri} color={r.color} size={28} />
          </span>
          <span className={s.tileText}>
            <span className={`num ${s.tileValue}`}>{r.mark !== null ? fmtPrice(r.mark) : "—"}</span>
            <span className={s.tileLabel}>
              {r.symbol} mark
              {r.change24h !== null ? <span className={`num ${r.change24h >= 0 ? "up" : "down"}`}> {fmtMove(r.change24h, 2)}</span> : null}
            </span>
          </span>
        </Link>
      ))}
      <Link href="/markets" className={`${s.tile} ${s.tileTotal}`}>
        <span className={s.tileLabel}>Phoenix open interest</span>
        <span className={`num ${s.tileValue}`}>{fmtUsdCompact(view.totals.all.oiUsd)}</span>
        <span className={s.tileLabel}>{view.totals.all.count} markets</span>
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
          <span className={s.chartLabel}>SOL · Phoenix mark</span>
          <span className={`num ${s.chartPrice}`}>{d?.row.mark != null ? fmtPrice(d.row.mark) : "—"}</span>
        </div>
        <div className="seg" aria-label="Chart range">
          <span>1h</span>
          <span aria-pressed="true">1d</span>
          <span>Releases</span>
        </div>
      </div>
      {d?.bars ? <HeroChart bars={d.bars} events={d.events} /> : <p className="small faint">Phoenix chart data did not answer just now.</p>}
    </>
  );
}

async function NextPrints() {
  const now = await requestNow();
  const upcoming = (await getUpcoming(now)).slice(0, 4);
  const { exposures } = demoView();
  return (
    <ul className={s.historyList}>
      {upcoming.map((e) => {
        const x = exposures.find((q) => q.event.slug === e.slug);
        return (
          <li key={e.slug}>
            <Link href={`/e/${e.slug}`} className={s.historyRow}>
              <span className={s.historyIcon} data-kind={e.kind}>
                <Icon name={e.kind === "earnings" ? "markets" : e.kind === "fomc" ? "target" : "calendar"} size={16} />
              </span>
              <span className={s.historyText}>
                <span className={s.historyTitle}>{e.short}</span>
                <span className="num tiny faint">
                  {fmtDayEt(e.at)} · {fmtEt(e.at)}
                </span>
              </span>
              <span className={s.historyVal}>
                <span className="num" data-band-text={x ? band(x.maxOdds) : undefined}>
                  {x ? fmtProb(x.maxOdds) : "—"}
                </span>
                <span className={s.status}>
                  <span data-dot={x ? band(x.maxOdds) : "calm"} /> demo book
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------- Problem (template: Features bento) ---------- */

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
    body: "Crypto futures liquidated around the same CPI release, $589M of it longs. The screen showed a liq price and nothing else.",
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
    body: "Of forced liquidations across crypto derivatives in a single year. Most of it bunched around scheduled moments.",
    source: { label: "CoinGlass, 2025 tally", href: "https://www.coinglass.com/LiquidationData" },
  },
];

function Problem() {
  const { exposures, wallet } = demoView();
  const x = exposures[0]!;
  const p = wallet.positions.find((q) => q.market === "SOL") ?? wallet.positions[0]!;
  const o = x.odds.find((q) => q.market === p.market && q.side === p.side) ?? x.odds[0]!;
  return (
    <section id="problem" className={`page ${s.section}`} aria-labelledby="problem-h">
      <Head
        id="problem-h"
        tag="The Problem"
        title="Liquidations Bunch Up In Minutes"
        sub="A position shows where it gets liquidated and says nothing about how likely that is before Wednesday at 2pm. Prediction markets already price the print. Nobody has put that price next to the position."
      />
      <div className={`${s.bento} reveal`}>
        <BentoCard item={PROBLEM[0]!} narrow>
          <div className={s.flow}>
            <span className={s.flowCard} style={{ left: "8%", top: "16%" }}>
              <span className={s.flowLabel}>Quiet day</span>
              <span className={`num ${s.flowVal}`}>{fmtProb(o.quiet)}</span>
              <span className={s.flowPill} data-tone="calm">
                <i /> {p.market} {fmtLev(p.leverage)}
              </span>
            </span>
            <span className={s.flowCard} style={{ right: "6%", top: "15%" }}>
              <span className={s.flowLabel}>Liq level</span>
              <span className={`num ${s.flowVal}`}>{fmtLiqMove(p.side, p.liqDistance)}</span>
              <span className={s.flowPill} data-tone="calm">
                <i /> from mark
              </span>
            </span>
            <span className={`${s.flowCard} ${s.flowHot}`} style={{ left: "34%", top: "52%" }}>
              <span className={s.flowLabel}>{x.event.short}</span>
              <span className={`num ${s.flowVal}`}>{fmtProb(o.withEvent)}</span>
              <span className={s.flowPill} data-tone="hot">
                <i /> {fmtMultiple(o.withEvent, o.quiet) ?? "many times"}
              </span>
            </span>
            <svg className={s.flowLines} viewBox="0 0 400 300" aria-hidden="true">
              <path d="M70 90v90h90M330 90v90h-90" />
            </svg>
          </div>
        </BentoCard>
        <BentoCard item={PROBLEM[1]!}>
          <SpikeChart />
        </BentoCard>
        <BentoCard item={PROBLEM[2]!}>
          <div className={s.compare}>
            <span className="tiny faint">
              Same position, same 90 minutes · {p.market} {p.side} {fmtLev(p.leverage)}
            </span>
            <CompareRow label="A quiet Tuesday" p={o.quiet} />
            <CompareRow label={`Through ${x.event.phrase}`} p={o.withEvent} strong />
            <span className="tiny faint">
              <span className="num">{fmtMultiple(o.withEvent, o.quiet)}</span> the risk, and the trading screen says nothing. <ModeledBadge />
            </span>
          </div>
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
  // Log scale so 0.07% and 9.7% are both visible: 0.001% .. 100%.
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

/** Liquidations by five-minute bucket around a print: an illustration of the shape, not data. */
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
        <span className={s.spikePrint}>Print</span>
        <span>+45 min</span>
      </div>
    </div>
  );
}

/* ---------- How it works (template: Crypto Infrastructure rows) ---------- */

function How() {
  return (
    <section id="how" className={`page ${s.section}`} aria-labelledby="how-h">
      <Head
        id="how-h"
        tag="How It Works"
        title={
          <>
            One Number, Honestly Built. <br className={s.br} />
            One Button To Change It.
          </>
        }
        sub="Paste any Solana wallet. Brace reads its positions from the venues' public APIs, puts every scheduled event on one slate, and prices each one against each position."
      />
      <div className={s.rows}>
        <div className={s.stripes} aria-hidden="true" />
        <div className={s.rowItem}>
          <div className={`${s.rowText} reveal-left`}>
            <h3 className={s.h4}>See Every Print That Moves Your Book</h3>
            <p>
              The week as a fixture list: the jobs report, the Fed and its press conference, CPI, and earnings on every equity perp you hold. Each row counts
              down and shows the positions it will move.
            </p>
            <Link href="/events" className={s.more}>
              Open the slate <Icon name="arrow" size={16} />
            </Link>
          </div>
          <div className={`${s.rowArt} reveal-right`}>
            <span className={s.rowGlow} />
            <div className={s.glass}>
              <span className={s.glassTitle}>The slate</span>
              <Suspense fallback={<div style={{ minHeight: 240 }} />}>
                <SlateMini />
              </Suspense>
            </div>
          </div>
        </div>
        <div className={`${s.rowItem} ${s.rowFlip}`}>
          <div className={`${s.rowText} reveal-right`}>
            <h3 className={s.h4}>Liq Odds For Every Position</h3>
            <p>
              The modeled chance price touches your liquidation level in the 90 minutes around the release, next to the same window on a quiet day.
              Volatility, jump size and margin math are one tap away.
            </p>
            <Link href="/w/demo" className={s.more}>
              See the demo book <Icon name="arrow" size={16} />
            </Link>
          </div>
          <div className={`${s.rowArt} reveal-left`}>
            <OddsPhone />
          </div>
        </div>
        <div className={s.rowItem}>
          <div className={`${s.rowText} reveal-left`}>
            <h3 className={s.h4}>One Button To Take It Off</h3>
            <p>
              Timeout cuts leverage for the window and restores it after, for trading fees. Hedge and Floor buy the outcome that pays if the print goes against
              you. Every ticket shows the cost and your odds afterwards, and you sign it yourself.
            </p>
            <Link href="/w/demo/n/SOL-1" className={s.more}>
              Open a ticket <Icon name="arrow" size={16} />
            </Link>
          </div>
          <div className={`${s.rowArt} reveal-right`}>
            <span className={`${s.rowGlow} ${s.rowGlowTl}`} />
            <TicketMini />
          </div>
        </div>
      </div>
    </section>
  );
}

async function SlateMini() {
  const now = await requestNow();
  const upcoming = (await getUpcoming(now)).slice(0, 4);
  const { exposures } = demoView();
  return (
    <ul className={s.alerts}>
      {upcoming.map((e, i) => {
        const x = exposures.find((q) => q.event.slug === e.slug);
        return (
          <li key={e.slug} style={{ opacity: 1 - i * 0.22 }}>
            <span className={s.historyIcon} data-kind={e.kind}>
              <Icon name={e.kind === "earnings" ? "markets" : e.kind === "fomc" ? "target" : "calendar"} size={16} />
            </span>
            <span className={s.historyText}>
              <span className={s.alertTitle}>{e.short}</span>
              <span className="num tiny faint">
                {fmtDayEt(e.at)} · {fmtEt(e.at)}
              </span>
            </span>
            <span className={s.historyVal}>
              <span className="num">{x ? fmtProb(x.maxOdds) : "—"}</span>
              <span className={s.status}>
                <span data-dot={x ? band(x.maxOdds) : "calm"} /> {x ? "your odds" : "on the slate"}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function OddsPhone() {
  const { wallet, exposures } = demoView();
  const x = exposures[0]!;
  const rows = wallet.positions.slice(0, 4).map((p) => ({ p, o: x.odds.find((q) => q.market === p.market && q.side === p.side) }));
  const max = Math.max(...rows.map((r) => r.o?.withEvent ?? 0), 0.0001);
  return (
    <div className={s.phone}>
      <span className={s.phoneNotch} />
      <div className={s.phoneHead}>
        <span>Liq odds</span>
        <span className="tiny faint">through {x.event.short}</span>
      </div>
      <ul className={s.phoneRows}>
        {rows.map(({ p, o }) => (
          <li key={p.id}>
            <span className={s.phoneSym}>
              {p.market}{" "}
              <span className="side" data-side={p.side}>
                {p.side}
              </span>
            </span>
            <span className={s.phoneBar}>
              <span style={{ width: `${Math.max(4, ((o?.withEvent ?? 0) / max) * 100)}%` }} data-band={o ? band(o.withEvent) : undefined} />
            </span>
            <span className="num" data-band-text={o ? band(o.withEvent) : undefined}>
              {o ? fmtProb(o.withEvent) : "—"}
            </span>
          </li>
        ))}
      </ul>
      <span className={s.phoneTip}>
        <i /> quiet day {rows[0]?.o ? fmtProb(rows[0].o.quiet) : "—"}
      </span>
    </div>
  );
}

function TicketMini() {
  return (
    <div className={`${s.glass} ${s.ticket}`}>
      <label className={s.tField}>
        <span>Play</span>
        <span className={s.tInput}>
          Timeout · SOL long <Icon name="bolt" size={16} />
        </span>
      </label>
      <label className={s.tField}>
        <span>Leverage for the window</span>
        <span className={`num ${s.tInput}`}>
          20x → 5x <Icon name="arrow" size={16} />
        </span>
      </label>
      <span className={s.tBtn}>
        Arm Timeout <Icon name="bolt" size={18} />
      </span>
      <span className={s.tCheck}>
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="m5 12.5 4.5 4.5L19 7.5" />
        </svg>
        Restores 20x after the window · fees about $5
      </span>
    </div>
  );
}

/* ---------- Who it's for (template: Benefits) ---------- */

const WHO = [
  {
    who: "Active Perp Traders",
    line: "$1k to $50k accounts at 10x or more",
    href: "/w/demo",
    cta: "See the demo book",
    art: "checker",
    icon: "M4 19.5h16M6.5 16V11M10.5 16V6M14.5 16v-7M18.5 16V8.5",
  },
  {
    who: "Small Wallets",
    line: "The same number, free, and a near-free Timeout",
    href: "/risk",
    cta: "Check a wallet",
    art: "grid",
    icon: "M12 3.5 4.5 6.5v5c0 4.4 3.2 7.7 7.5 9 4.3-1.3 7.5-4.6 7.5-9v-5L12 3.5Z",
  },
  {
    who: "Wallets And Venues",
    line: "Liq odds as JSON for any wallet, public",
    href: "/api/v1/events",
    cta: "Read the API",
    art: "blocks",
    icon: "M8 7 3.5 12 8 17M16 7l4.5 5-4.5 5M13.5 4.5l-3 15",
  },
];

function Who() {
  return (
    <section id="who" className={`page ${s.section}`} aria-labelledby="who-h">
      <Head
        id="who-h"
        tag="Who It's For"
        title="Built For Whoever Holds Through The Print"
        sub="For the trader at 20x into Wednesday's Fed, for the $40 wallet that gets wiped first, and for the wallet or venue that wants this number on its own perps tab."
      />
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

/* ---------- Coverage (template: Integration portal) ---------- */

function Coverage() {
  return (
    <section id="coverage" className={`page ${s.section}`} aria-labelledby="cov-h">
      <Head
        id="cov-h"
        tag="Coverage"
        title="Not Just The Fed. Every Print."
        sub="Macro releases, the rates path, earnings on every equity perp, commodities, FX and crypto: every scheduled moment that moves a perp, across every Phoenix market."
      />
      <div className={`${s.center} reveal`}>
        <Link href="/markets" className="btn btn-lg">
          Browse every market <Icon name="arrow" size={17} className="arrow" />
        </Link>
      </div>
      <Suspense fallback={<div className={s.portal} />}>
        <Portal />
      </Suspense>
    </section>
  );
}

async function Portal() {
  const now = await requestNow();
  const [view, upcoming] = await Promise.all([getMarketsView(now), getUpcoming(now)]);
  const want = ["SOL", "BTC", "ETH", "NVDA", "GOLD", "TSLA", "EUR"];
  const coins = want.map((w) => view.rows.find((r) => r.symbol === w)).filter((r): r is MarketRow => !!r);
  const spots = [
    { l: "20%", t: "42%" },
    { l: "52%", t: "14%" },
    { l: "63%", t: "26%" },
    { l: "74%", t: "30%" },
    { l: "36%", t: "24%" },
    { l: "44%", t: "48%" },
    { l: "82%", t: "12%" },
  ];
  const chips = [
    `${upcoming.length} prints on the slate`,
    `${view.totals.equities.count} equity perps`,
    `${view.totals.commodities.count + view.totals.fx.count} commodities & FX`,
    `${view.totals.crypto.count} crypto perps`,
    kalshiShown() ? "Kalshi rates path" : "Fed calendar",
    "5 venues for My risk",
  ];
  return (
    <>
      <div className={`${s.portal} reveal-scale`}>
        <svg className={s.beams} viewBox="0 0 574 300" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="beam" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#40f1f0" stopOpacity="0" />
              <stop offset="0.45" stopColor="#40f1f0" stopOpacity="0.75" />
              <stop offset="0.85" stopColor="#40f1f0" stopOpacity="0.55" />
              <stop offset="1" stopColor="#ff8b73" stopOpacity="0.95" />
            </linearGradient>
            <linearGradient id="beam-edge" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#6effff" stopOpacity="0" />
              <stop offset="1" stopColor="#6effff" stopOpacity="0.8" />
            </linearGradient>
          </defs>
          <path d="M40 0C130 40 150 170 150 300H424C424 170 444 40 534 0Z" fill="url(#beam)" opacity="0.85" />
          {[150, 210, 270, 330, 390].map((x, i) => (
            <path key={x} d={`M${60 + i * 113} 0C${x - 10} 90 ${x} 200 ${x + 12} 300`} stroke="url(#beam-edge)" strokeWidth="1.2" fill="none" />
          ))}
        </svg>
        {coins.map((c, i) => (
          <span key={c.symbol} className={s.coin} style={{ left: spots[i]!.l, top: spots[i]!.t, animationDelay: `${i * 0.6}s` }} title={c.symbol}>
            <MarketLogo symbol={c.symbol} uri={c.logoUri} color={c.color} size={26} />
          </span>
        ))}
        <span className={s.portalBase}>
          <Wordmark size={34} />
        </span>
      </div>
      <ul className={`${s.chips} reveal`}>
        {chips.map((c) => (
          <li key={c} className="num">
            {c}
          </li>
        ))}
      </ul>
    </>
  );
}

/* ---------- Plays (template: Pricing) ---------- */

const PLAYS = [
  {
    name: "Hedge",
    label: "Pays on the bad print",
    cost: "$21.34",
    unit: "/ this print",
    icon: "M12 3.5 4.5 6.5v5c0 4.4 3.2 7.7 7.5 9 4.3-1.3 7.5-4.6 7.5-9v-5L12 3.5Z",
    points: ["Buys the outcome that hurts you", "Pays $500 on a bigger hike", "Keeps the position as it is", "Priced from the live book"],
  },
  {
    name: "Timeout",
    label: "Most used",
    cost: "$5.25",
    unit: "/ the window",
    icon: "M13 3.5 5.5 13.5H12l-1 7 7.5-10H12l1-7Z",
    points: ["Cuts leverage for 90 minutes", "Restores it after the print", "Liq odds to about 0%", "Costs trading fees only"],
    special: true,
  },
  {
    name: "Floor",
    label: "Caps the loss",
    cost: "$42.70",
    unit: "/ this print",
    icon: "M4.5 19.5h15M7 15.5h10M9.5 11.5h5M12 4.5v7",
    points: ["A floor under the position", "Worst case $306 → $143", "Stays on through the release", "Settles with the market"],
  },
];

function Plays() {
  return (
    <section id="plays" className={`page ${s.section}`} aria-labelledby="plays-h">
      <Head
        id="plays-h"
        tag="Neutralize"
        title="Three Ways To Take Risk Off"
        sub="Every ticket shows what it costs and what your odds become. A $10,000 SOL long at 20x through the Fed, priced from the product brief."
      />
      <div className={s.plans}>
        {PLAYS.map((p, i) => (
          <article key={p.name} className={`${s.plan} reveal`} data-special={p.special ? "" : undefined} style={{ animationDelay: `${i * 80}ms` }}>
            <div className={s.planTop}>
              <span className={s.planIcon}>
                <svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d={p.icon} />
                </svg>
              </span>
              <h3 className={s.h6}>{p.name}</h3>
            </div>
            <div className={s.planBody}>
              <span className="chip" data-tone="accent">
                {p.label}
              </span>
              <p className={s.planPrice}>
                <span className={`num ${s.h4}`}>{p.cost}</span>
                <span className="muted">{p.unit}</span>
              </p>
              <Link href="/w/demo/n/SOL-1" className={`btn ${p.special ? "btn-primary" : ""} ${s.planBtn}`}>
                <span>Open the ticket</span>
                <Icon name="arrow" size={17} className="arrow" />
              </Link>
              <ul className={s.planList}>
                {p.points.map((x) => (
                  <li key={x}>
                    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m5 12.5 4.5 4.5L19 7.5" />
                    </svg>
                    {x}
                  </li>
                ))}
              </ul>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

/* ---------- FAQ ---------- */

const FAQ = [
  {
    q: "What does Brace show me?",
    a: "Every scheduled event that can move your positions, with a countdown, and for each position the modeled odds that the event liquidates it, next to the same window on a quiet day.",
  },
  {
    q: "How are the liq odds built?",
    a: "The chance price touches your liquidation level in the 90 minutes around the release: a random walk at the asset's volatility plus a jump at the release, sized from how that release has moved the asset before. Every input sits one tap from the number.",
  },
  {
    q: "Do I need to connect a wallet?",
    a: "No. Paste any Solana wallet and Brace reads its positions from the venues' public APIs. Connect only to act on a ticket, and you sign every transaction yourself.",
  },
  {
    q: "Which venues and events are covered?",
    a: "My risk reads Phoenix, Jupiter Perps, Pacifica, BULK and Bullet. The slate carries the jobs report, CPI, the Fed and its press conference, and earnings for every equity perp on Phoenix.",
  },
  {
    q: "How do I know the numbers are right?",
    a: "Before each print Brace snapshots every quote across Phoenix; after it, the real price path decides which levels were touched. Quoted against realized, per event, on the Receipts and Accuracy pages.",
  },
];

function Faq() {
  return (
    <section id="faq" className={`page ${s.section}`} aria-labelledby="faq-h">
      <Head
        id="faq-h"
        tag="FAQ"
        title="Your Questions, Answered"
        sub="Liquidation odds can feel like a black box. Here is how the number is built, where the data comes from and how it gets checked."
      />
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

/* ---------- Proof (template: Testimonials) ---------- */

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
        sub="Live, not a mockup. Every number below was read from Phoenix, the prediction markets or Brace's own receipts within the last minute."
      />
      <Suspense fallback={<div className={s.carousel} style={{ minHeight: 377 }} />}>
        <ProofSlides />
      </Suspense>
    </section>
  );
}

async function ProofSlides() {
  const now = await requestNow();
  const [upcoming, fed, view, cal] = await Promise.all([getUpcoming(now), kalshiShown() ? getFedOdds() : Promise.resolve(null), getMarketsView(now), getCalibration()]);
  const next = upcoming[0];
  const board = next ? await getBoard(next.slug) : null;
  const b = board && !board.sample ? board.data : null;
  const earnings = view.rows.filter((r) => r.nextEarnings).sort((a, c) => a.nextEarnings!.date.localeCompare(c.nextEarnings!.date));
  const settled = cal.data.events.filter((e) => e.state === "settled").length;
  return (
    <Carousel label="Live proof">
      <Slide
        href={next ? `/e/${next.slug}` : "/board"}
        quote={
          b
            ? `${fmtUsdCompact(b.notionalAbove25)} of ${fmtUsdCompact(b.notional)} Phoenix open interest carries liq odds above 25% into ${next?.phrase ?? "the print"}, across ${b.wallets} wallets.`
            : `The board publishes the Phoenix open interest at risk when the pre-print snapshot of every position is taken${next ? `, before ${next.phrase}` : ""}.`
        }
        who="The Board"
        role={`Phoenix trader state${b?.takenAt ? `, snapshot ${fmtEt(b.takenAt)}` : ", before each print"}`}
        icon="board"
      />
      <Slide
        href="/markets"
        quote={`${fmtUsdCompact(view.totals.all.oiUsd)} of open interest across ${view.totals.all.count} Phoenix markets: ${view.totals.crypto.count} crypto, ${view.totals.equities.count} equities, ${view.totals.commodities.count} commodities and ${view.totals.fx.count} FX, each with its next release priced.`}
        who="Phoenix Perps"
        role="Phoenix public API, refreshed every 30 s"
        icon="markets"
      />
      {fed ? (
        <Slide
          href="/markets/predictions"
          quote={`${Math.round(fed.lines[0]!.p * 100)}% for ${fed.lines[0]!.label.toLowerCase()} at the ${fed.title.replace(/\?$/, "").replace(/^Fed decision in /, "")} meeting${fed.lines[1] ? `; ${fed.lines[1].label.toLowerCase()} ${Math.round(fed.lines[1].p * 100)}%` : ""}. The crowd's price, next to what it does to your book.`}
          who="Rates Path"
          role="Kalshi public market data, live"
          icon="target"
        />
      ) : earnings[0] ? (
        <Slide
          href="/markets?c=earnings"
          quote={`${earnings[0].symbol} reports ${fmtDayEt(`${earnings[0].nextEarnings!.date}T17:00:00Z`)}, with ${fmtUsdCompact(earnings[0].oiUsd)} open on its perp${earnings.length > 1 ? `; ${earnings.length - 1} more equity perps report in the next 30 days` : ""}.`}
          who="Earnings"
          role="Phoenix market metadata, live"
          icon="calendar"
        />
      ) : null}
      <Slide
        href="/calibration"
        quote={
          cal.data.totalPositions
            ? `${cal.data.totalPositions.toLocaleString("en-US")} positions scored against the real price path across ${settled} prints. Quoted before, realized after, all public.`
            : `${upcoming.length} prints to be scored this week: ${upcoming.map((e) => e.short).join(", ")}. Every quote is checked against the real price path and published.`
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

/* ---------- Final CTA ---------- */

function FinalCta() {
  const { wallet, exposures } = demoView();
  const x = exposures[0]!;
  const rows = wallet.positions.map((p) => ({ p, o: x.odds.find((q) => q.market === p.market && q.side === p.side) }));
  return (
    <section className={`page ${s.section} ${s.ctaSection}`} aria-labelledby="cta-h">
      <div className={`${s.ctaText} reveal-left`}>
        <Suspense fallback={<span className="eyebrow">Get Started</span>}>
          <CtaTag />
        </Suspense>
        <h2 id="cta-h" className={s.h3}>
          Check Your Book Before The Next Print Does
        </h2>
        <p className={s.sub} style={{ textAlign: "left", marginInline: 0 }}>
          Paste a wallet, see the odds, take the risk off in one signed transaction. Or let the 30-second tour walk you through the demo book.
        </p>
        <div className={s.ctas} style={{ justifyContent: "flex-start" }}>
          <Link href="/w/demo?tour=1" className="btn btn-primary btn-lg">
            Take the tour <Icon name="arrow" size={17} className="arrow" />
          </Link>
          <Link href="/today" className="btn btn-lg">
            Open the app <Icon name="arrow" size={17} className="arrow" />
          </Link>
        </div>
      </div>
      <div className={`${s.ctaArt} reveal-right`}>
        <span className={s.spark} style={{ left: "-16%", top: "86%" }} />
        <div className={s.ctaPanel}>
          <div className="panel-head">
            <span className="row" style={{ "--gap": "8px" } as React.CSSProperties}>
              <strong style={{ fontWeight: 500 }}>Demo book</strong>
              <span className="faint num">${wallet.equity.toLocaleString("en-US")} equity</span>
            </span>
            <ModeledBadge />
          </div>
          <div className={s.ctaEvent}>
            <span className="tiny faint">Through</span>
            <span className={s.h6}>{x.event.title}</span>
          </div>
          <ul className={s.ctaRows}>
            {rows.map(({ p, o }) => (
              <li key={p.id}>
                <span className={s.ctaPos}>
                  <strong>{p.market}</strong>
                  <span className="side" data-side={p.side}>
                    {p.side}
                  </span>
                  <span className="num faint">{fmtLev(p.leverage)}</span>
                </span>
                <span className="num small faint">liq {fmtLiqMove(p.side, p.liqDistance)}</span>
                <span className={`num ${s.ctaP}`} data-band-text={o ? band(o.withEvent) : undefined}>
                  {o ? fmtProb(o.withEvent) : "—"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

async function CtaTag() {
  const now = await requestNow();
  const [next] = await getUpcoming(now);
  return (
    <span className="eyebrow">
      {next ? (
        <>
          {next.short} in&nbsp;
          <Countdown to={next.at} serverNow={now} className="num" />
        </>
      ) : (
        "Get Started"
      )}
    </span>
  );
}
