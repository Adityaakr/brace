import Link from "next/link";
import { Suspense } from "react";
import { AddressForm } from "./_components/address-form";
import { Countdown } from "./_components/Countdown";
import { Icon } from "./_components/Icon";
import { MarketLogo } from "./_components/markets/MarketLogo";
import { MarketingHeader } from "./_components/SiteHeader";
import { ModeledBadge } from "./_components/Odds";
import { getFedOdds, getMarketsView, kalshiShown } from "./_lib/catalog";
import { demoView, getBoard, getCalibration, getUpcoming } from "./_lib/data";
import { band, fmtDayEt, fmtEt, fmtIst, fmtLev, fmtLiqMove, fmtMove, fmtMultiple, fmtPrice, fmtProb, fmtUsdCompact } from "./_lib/format";
import { requestNow } from "./_lib/time";
import s from "./page.module.css";

/*
 * The landing page is one argument, in order: the hook, the problem with
 * sourced numbers, how the product works (shown with its own UI), live proof,
 * what it covers, who it is for. Everything numeric is either live data, the
 * demo book's model output, or a sourced figure with its link.
 */

export default function Home() {
  return (
    <div data-marketing="">
      <MarketingHeader />
      <Hero />
      <Suspense fallback={<div className={s.tickerShell} />}>
        <Ticker />
      </Suspense>
      <Problem />
      <How />
      <Proof />
      <Coverage />
      <Who />
      <FinalCta />
    </div>
  );
}

/* ---------- Hero ---------- */

function Hero() {
  return (
    <section className={s.hero}>
      <div className={`page ${s.heroGrid}`}>
        <div className={s.heroCopy}>
          <Suspense fallback={<NextPill />}>
            <NextEventPill />
          </Suspense>
          <h1 className={s.h1}>
            <span className="sr-only">Brace: </span>
            Know the odds the print liquidates you, <span className="dim">before it lands.</span>
          </h1>
          <p className={s.lede}>
            The jobs report, the Fed and CPI move leveraged perps in minutes. Brace puts every scheduled event on one slate, prices the odds each one
            liquidates each Phoenix position you hold, and gives you one button to take that risk off.
          </p>
          <div className={s.heroForm}>
            <AddressForm />
          </div>
          <ul className={s.heroProof}>
            <li>Any wallet, no login</li>
            <li>Every input shown</li>
            <li>A public receipt after every print</li>
          </ul>
        </div>
        <BookPanel />
      </div>
    </section>
  );
}

function NextPill({ children }: { children?: React.ReactNode }) {
  return (
    <span className={s.pill}>
      <span className="live-dot" aria-hidden="true" />
      {children ?? <span className="faint">Loading the slate…</span>}
    </span>
  );
}

async function NextEventPill() {
  const now = await requestNow();
  const [next] = await getUpcoming(now);
  if (!next) return <NextPill>The event desk for leveraged traders</NextPill>;
  return (
    <NextPill>
      <Link href={`/e/${next.slug}`} className={s.pillLink}>
        <span>{next.title}</span>
        <span className="faint">in</span>
        <Countdown to={next.at} serverNow={now} className="num" />
        <Icon name="arrow" size={14} />
      </Link>
    </NextPill>
  );
}

/** The demo book as the product shows it: the next print, each position's odds, and the play. */
function BookPanel() {
  const { wallet, exposures } = demoView();
  const x = exposures[0]!;
  const ev = x.event;
  const rows = wallet.positions.map((p) => ({ p, o: x.odds.find((q) => q.market === p.market && q.side === p.side) }));
  const sol = rows.find((r) => r.p.market === "SOL") ?? rows[0]!;
  return (
    <div className={s.stage} aria-label="Example: the demo book through the next print">
      <div className={`panel ${s.book}`}>
        <div className="panel-head">
          <span className="row" style={{ "--gap": "8px" } as React.CSSProperties}>
            <strong style={{ fontWeight: 560 }}>Demo book</strong>
            <span className="faint num">${wallet.equity.toLocaleString("en-US")} equity</span>
          </span>
          <ModeledBadge />
        </div>
        <div className={s.bookEvent}>
          <span className="small faint">Through</span>
          <span className={s.bookEventTitle}>{ev.title}</span>
          <span className="small faint num">
            {fmtDayEt(ev.at)} · {fmtEt(ev.at)} · {fmtIst(ev.at)}
          </span>
        </div>
        <ul className={s.bookRows}>
          {rows.map(({ p, o }) => (
            <li key={p.id} className={s.bookRow}>
              <span className={s.bookPos}>
                <span className={s.bookSym}>{p.market}</span>
                <span className="side" data-side={p.side}>
                  {p.side}
                </span>
                <span className="num faint">{fmtLev(p.leverage)}</span>
              </span>
              <span className={`num small faint ${s.bookLiq}`}>liq {fmtLiqMove(p.side, p.liqDistance)}</span>
              <span className={s.bookOdds}>
                <span className={`num ${s.bookP}`} data-band-text={o ? band(o.withEvent) : undefined}>
                  {o ? fmtProb(o.withEvent) : "—"}
                </span>
                <span className="num tiny faint">quiet {o ? fmtProb(o.quiet) : "—"}</span>
              </span>
            </li>
          ))}
        </ul>
        {sol.o ? (
          <div className={s.bookPlay}>
            <div className="stack" style={{ "--gap": "2px" } as React.CSSProperties}>
              <span className="small">
                <strong style={{ fontWeight: 560 }}>Timeout</strong> <span className="faint">· SOL to 5x for the 90 minutes, then restore</span>
              </span>
              <span className="tiny faint num">
                liq odds {fmtProb(sol.o.withEvent)} → ~0% · fees about $5
              </span>
            </div>
            <Link href="/w/demo" className="btn btn-primary btn-sm">
              Open the demo book
            </Link>
          </div>
        ) : null}
      </div>
      <p className={s.stageNote}>
        Liq odds: the chance price touches the liquidation level in the 90 minutes around the release, against the same window on a quiet day
        {sol.o ? ` (${fmtMultiple(sol.o.withEvent, sol.o.quiet) ?? "many times"} the risk for the SOL long)` : ""}.
      </p>
    </div>
  );
}

/* ---------- Live ticker ---------- */

async function Ticker() {
  const now = await requestNow();
  const view = await getMarketsView(now);
  const top = view.rows.filter((r) => r.mark !== null && r.oiUsd > 0).slice(0, 18);
  if (!top.length) return <div className={s.tickerShell} />;
  const items = top.map((r) => (
    <Link key={r.symbol} href="/markets" className={s.tick} tabIndex={-1}>
      <MarketLogo symbol={r.symbol} uri={r.logoUri} color={r.color} size={16} />
      <span className={s.tickSym}>{r.symbol}</span>
      <span className="num">{fmtPrice(r.mark!)}</span>
      {r.change24h !== null ? <span className={`num ${r.change24h >= 0 ? "up" : "down"}`}>{fmtMove(r.change24h, 2)}</span> : null}
    </Link>
  ));
  return (
    <div className={s.tickerShell}>
      <div className={s.tickerLabel}>
        <span className="live-dot" aria-hidden="true" />
        <span>
          Phoenix · <span className="num">{view.totals.all.count}</span> markets · <span className="num">{fmtUsdCompact(view.totals.all.oiUsd)}</span> open
          interest
        </span>
      </div>
      <div className={s.ticker} aria-label="Live Phoenix prices">
        <div className={s.tickerTrack}>
          {items}
          <span aria-hidden="true" className={s.tickerDup}>
            {items}
          </span>
        </div>
      </div>
    </div>
  );
}

/* ---------- Problem ---------- */

const PROBLEM_STATS = [
  {
    value: "$200M",
    label: "of leveraged longs liquidated within five minutes of October's CPI print on November 10 (other tallies say $170M to $178M)",
    source: { label: "BeInCrypto via Mitrade", href: "https://www.mitrade.com/insights/news/live-news/article-3-2245918-20261110" },
  },
  {
    value: "$716M",
    label: "of crypto futures liquidated in the 24 hours around the same print, $589M of it longs",
    source: { label: "Coinglass via TMGM", href: "https://www.tmgm.com/en/analysis/market-news/article/bitcoin-crypto-market-fall-as-hot-us-inflation-triggers-700-million-in-liquidations-202611102102" },
  },
  {
    value: "$1.11B",
    label: "lost by front-end, mostly retail, traders on Hyperliquid: $725M in fees, $226M to liquidations",
    source: { label: "Jia, Moallemi, Wang and Zeng, AFT 2026", href: "https://drops.dagstuhl.de/entities/document/10.4230/LIPIcs.AFT.2026.36" },
  },
  {
    value: "~$150B",
    label: "of forced liquidations across crypto derivatives in 2025",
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
      <div className={s.split}>
        <div>
          <span className="eyebrow">The problem</span>
          <h2 id="problem-h" className={s.h2}>
            Liquidations bunch up in minutes. <span className="dim">The trading screen prices none of it.</span>
          </h2>
        </div>
        <p className={s.splitLede}>
          A position shows where it gets liquidated and says nothing about how likely that is before Wednesday at 2pm. Prediction markets already price
          the print. Nobody has put that price next to the position.
        </p>
      </div>

      <dl className={s.problemStats}>
        {PROBLEM_STATS.map((st) => (
          <div key={st.value} className={s.problemStat}>
            <dt className="num">{st.value}</dt>
            <dd>
              {st.label}
              <a href={st.source.href} className={s.source} target="_blank" rel="noopener noreferrer">
                {st.source.label}
              </a>
            </dd>
          </div>
        ))}
      </dl>

      <figure className={s.compare}>
        <figcaption className={s.compareCap}>
          <span className="small faint">Same position, same 90 minutes</span>
          <span>
            {p.market} {p.side} at {fmtLev(p.leverage)}, liquidated {fmtLiqMove(p.side, p.liqDistance)} from mark
          </span>
        </figcaption>
        <div className={s.compareRows}>
          <CompareRow label="A quiet Tuesday" p={o.quiet} />
          <CompareRow label={`Through ${x.event.phrase}`} p={o.withEvent} strong />
        </div>
        <p className={s.compareFoot}>
          <span className="num">{fmtMultiple(o.withEvent, o.quiet)}</span> the risk, and nothing on the trading screen says so. <ModeledBadge />
        </p>
      </figure>
    </section>
  );
}

function CompareRow({ label, p, strong }: { label: string; p: number; strong?: boolean }) {
  // Log scale so 0.07% and 9.7% are both visible: 0.001% .. 100%.
  const w = Math.max(1.5, ((Math.log10(Math.max(p, 1e-5)) + 5) / 5) * 100);
  return (
    <div className={s.compareRow}>
      <span className={s.compareLabel}>{label}</span>
      <span className={s.compareTrack} aria-hidden="true">
        <span data-strong={strong ? "" : undefined} data-band={band(p)} style={{ width: `${w}%` }} />
      </span>
      <span className={`num ${s.compareVal}`} data-band-text={strong ? band(p) : undefined}>
        {fmtProb(p)}
      </span>
    </div>
  );
}

/* ---------- How it works ---------- */

function How() {
  return (
    <section id="how" className={`page ${s.section}`} aria-labelledby="how-h">
      <div className={s.centerHead}>
        <span className="eyebrow">How it works</span>
        <h2 id="how-h" className={s.h2}>
          One number, <span className="serif">honestly</span> built. <span className="dim">One button to change it.</span>
        </h2>
      </div>
      <ol className={s.steps}>
        <li className={s.step}>
          <StepFigure>
            <SlateFigure />
          </StepFigure>
          <div className={s.stepText}>
            <h3>
              <span className={`num ${s.stepNum}`}>1</span> The slate
            </h3>
            <p>
              The week as a fixture list: the jobs report, the Fed and its press conference, CPI, and earnings on every equity perp you hold. Each row
              counts down and shows the positions it will move.
            </p>
          </div>
        </li>
        <li className={s.step}>
          <StepFigure>
            <OddsFigureMini />
          </StepFigure>
          <div className={s.stepText}>
            <h3>
              <span className={`num ${s.stepNum}`}>2</span> Liq odds
            </h3>
            <p>
              For each position and each event: the modeled chance price touches your liquidation level in the window, next to the same window on a
              quiet day. Volatility, jump size and margin math are one tap away.
            </p>
          </div>
        </li>
        <li className={s.step}>
          <StepFigure>
            <PlaysFigure />
          </StepFigure>
          <div className={s.stepText}>
            <h3>
              <span className={`num ${s.stepNum}`}>3</span> Neutralize
            </h3>
            <p>
              Three priced plays. Timeout cuts leverage for the window and restores it after, for trading fees. Hedge and Floor buy the outcome that pays
              if the print goes against you. Every ticket shows the cost and your odds afterwards.
            </p>
          </div>
        </li>
        <li className={s.step}>
          <StepFigure>
            <ReceiptFigure />
          </StepFigure>
          <div className={s.stepText}>
            <h3>
              <span className={`num ${s.stepNum}`}>4</span> The receipt
            </h3>
            <p>
              Before each print Brace snapshots every quote across Phoenix. After it, the real price path decides which levels were touched. Quoted
              against realized, public, per event.
            </p>
          </div>
        </li>
      </ol>
    </section>
  );
}

function StepFigure({ children }: { children: React.ReactNode }) {
  return <div className={s.stepFigure}>{children}</div>;
}

function SlateFigure() {
  const { exposures } = demoView();
  return (
    <ul className={s.miniSlate}>
      {exposures.slice(0, 3).map((x) => (
        <li key={x.event.slug}>
          <span className={s.miniDate}>
            <span className="tiny faint">{fmtDayEt(x.event.at).split(",")[0]}</span>
            <span className="num">{fmtDayEt(x.event.at).replace(/^\w+, \w+ /, "")}</span>
          </span>
          <span className={s.miniTitle}>
            {x.event.short}
            <span className="tiny faint num">{fmtEt(x.event.at)}</span>
          </span>
          <span className={`num ${s.miniP}`} data-band-text={band(x.maxOdds)}>
            {fmtProb(x.maxOdds)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function OddsFigureMini() {
  const { wallet, exposures } = demoView();
  const x = exposures[0]!;
  const p = wallet.positions.find((q) => q.market === "SOL") ?? wallet.positions[0]!;
  const o = x.odds.find((q) => q.market === p.market && q.side === p.side) ?? x.odds[0]!;
  return (
    <div className={s.miniOdds}>
      <span className="tiny faint">
        {p.market} {p.side} {fmtLev(p.leverage)} · {x.event.short}
      </span>
      <span className={`num ${s.miniBig}`} data-band-text={band(o.withEvent)}>
        {fmtProb(o.withEvent)}
      </span>
      <span className="tiny faint num">vs {fmtProb(o.quiet)} on a quiet day</span>
    </div>
  );
}

const PLAYS = [
  { name: "Timeout", cost: "$5.25", after: "~0%", note: "fees only" },
  { name: "Hedge", cost: "$21.34", after: "pays $500", note: "on a bigger hike" },
  { name: "Floor", cost: "$42.70", after: "loss capped", note: "$306 → $143" },
];

function PlaysFigure() {
  return (
    <ul className={s.miniPlays}>
      {PLAYS.map((p, i) => (
        <li key={p.name} data-first={i === 0 ? "" : undefined}>
          <span>{p.name}</span>
          <span className="num">{p.cost}</span>
          <span className="tiny faint">{p.after}</span>
        </li>
      ))}
      <li className={s.miniPlaysNote}>
        <span className="tiny faint">$10,000 SOL long at 20x through the Fed, from the product brief</span>
      </li>
    </ul>
  );
}

function ReceiptFigure() {
  return (
    <div className={s.miniReceipt}>
      <div className={s.miniReceiptRow}>
        <span className="tiny faint">Quoted before</span>
        <span className="num">9.7%</span>
      </div>
      <div className={s.miniReceiptRow}>
        <span className="tiny faint">Price moved</span>
        <span className="num down">−1.9%</span>
      </div>
      <div className={s.miniReceiptRow}>
        <span className="tiny faint">Level touched</span>
        <span className="num">No</span>
      </div>
      <span className="tiny faint">Example receipt line</span>
    </div>
  );
}

/* ---------- Live proof ---------- */

function Proof() {
  return (
    <section id="proof" className={`page ${s.section}`} aria-labelledby="proof-h">
      <div className={s.split}>
        <div>
          <span className="eyebrow">Live board</span>
          <h2 id="proof-h" className={s.h2}>
            Live, not a mockup. <span className="dim">Every number here was read in the last minute.</span>
          </h2>
        </div>
        <p className={s.splitLede}>
          Before each print, Brace quotes every open Phoenix position and publishes the total at risk. Media run liquidation stories after the fact. This is
          the same story before it happens.
        </p>
      </div>
      <Suspense fallback={<div className={s.proofGrid} style={{ minHeight: 260 }} />}>
        <ProofCards />
      </Suspense>
    </section>
  );
}

async function ProofCards() {
  const now = await requestNow();
  const [upcoming, fed, view, cal] = await Promise.all([getUpcoming(now), getFedOdds(), getMarketsView(now), getCalibration()]);
  const next = upcoming[0];
  const board = next ? await getBoard(next.slug) : null;
  const b = board && !board.sample ? board.data : null;
  return (
    <div className={s.proofGrid}>
      <Link href={next ? `/e/${next.slug}` : "/board"} className={`${s.proofCard} ${s.proofWide}`}>
        <span className={s.proofLabel}>
          <span className="live-dot" aria-hidden="true" /> The board{next ? ` · into ${next.phrase}` : ""}
        </span>
        {b ? (
          <>
            <span className={`num ${s.proofBig}`} data-band-text={b.notionalAbove25 ? "critical" : "calm"}>
              {fmtUsdCompact(b.notionalAbove25)}
            </span>
            <span className={s.proofText}>
              of {fmtUsdCompact(b.notional)} Phoenix open interest carries liq odds above 25% into the print, across {b.wallets} wallets
              {b.expectedLiquidations !== undefined ? `. The model expects ${b.expectedLiquidations.toFixed(1)} liquidations.` : "."}
            </span>
          </>
        ) : (
          <>
            <span className={`num ${s.proofBig}`}>{next ? <Countdown to={next.at} serverNow={now} /> : "—"}</span>
            <span className={s.proofText}>
              until the print. The board publishes the open interest at risk when the pre-print snapshot of every Phoenix position is taken.
            </span>
          </>
        )}
        <span className={s.proofSrc}>Phoenix trader state, snapshot {b?.takenAt ? fmtEt(b.takenAt) : "before each print"}</span>
      </Link>

      {kalshiShown() ? (
        <Link href="/markets/predictions" className={s.proofCard}>
          <span className={s.proofLabel}>Fed path · Kalshi</span>
          {fed ? (
            <>
              <span className={`num ${s.proofBig}`}>{Math.round(fed.lines[0]!.p * 100)}%</span>
              <span className={s.proofText}>
                {fed.lines[0]!.label} at {fed.title.replace(/\?$/, "").replace(/^Fed decision in /, "the ")} meeting
                {fed.lines[1] ? `; ${fed.lines[1].label.toLowerCase()} ${Math.round(fed.lines[1].p * 100)}%` : ""}
              </span>
            </>
          ) : (
            <span className={s.proofText}>Kalshi did not answer just now.</span>
          )}
          <span className={s.proofSrc}>Kalshi public market data, live</span>
        </Link>
      ) : (
        // Kalshi hidden (KALSHI_PUBLIC_DISPLAY=0): the next Phoenix earnings print instead, also live.
        <NextEarningsCard rows={view.rows} />
      )}

      <Link href="/markets" className={s.proofCard}>
        <span className={s.proofLabel}>Phoenix perps</span>
        <span className={`num ${s.proofBig}`}>{fmtUsdCompact(view.totals.all.oiUsd)}</span>
        <span className={s.proofText}>
          open interest across {view.totals.all.count} markets: {view.totals.crypto.count} crypto, {view.totals.equities.count} equities,{" "}
          {view.totals.commodities.count} commodities, {view.totals.fx.count} FX
        </span>
        <span className={s.proofSrc}>Phoenix public API, 30 s</span>
      </Link>

      <Link href="/calibration" className={s.proofCard}>
        <span className={s.proofLabel}>Track record</span>
        {cal.data.totalPositions ? (
          <>
            <span className={`num ${s.proofBig}`}>{cal.data.totalPositions.toLocaleString("en-US")}</span>
            <span className={s.proofText}>
              positions scored against the real price path across {cal.data.events.filter((e) => e.state === "settled").length} prints
            </span>
          </>
        ) : (
          <>
            <span className={`num ${s.proofBig}`}>{upcoming.length} prints</span>
            <span className={s.proofText}>
              to be scored this week: {upcoming.map((e) => e.short).join(", ")}. Every quote is checked against the real price path and published.
            </span>
          </>
        )}
        <span className={s.proofSrc}>Receipts and calibration, public</span>
      </Link>
    </div>
  );
}

/** The landing's third proof when Kalshi is hidden: the next equity perp to report, from Phoenix market metadata. */
function NextEarningsCard({ rows }: { rows: { symbol: string; nextEarnings?: { date: string }; oiUsd: number }[] }) {
  const next = rows.filter((r) => r.nextEarnings).sort((a, b) => a.nextEarnings!.date.localeCompare(b.nextEarnings!.date));
  const first = next[0];
  return (
    <Link href="/markets?c=earnings" className={s.proofCard}>
      <span className={s.proofLabel}>Earnings · Phoenix</span>
      {first ? (
        <>
          <span className={`num ${s.proofBig}`}>{first.symbol}</span>
          <span className={s.proofText}>
            reports {fmtDayEt(`${first.nextEarnings!.date}T17:00:00Z`)}, with {fmtUsdCompact(first.oiUsd)} open on its perp
            {next.length > 1 ? `; ${next.length - 1} more equity perps report in the next 30 days` : ""}.
          </span>
        </>
      ) : (
        <span className={s.proofText}>No equity perp reports in the next 30 days.</span>
      )}
      <span className={s.proofSrc}>Phoenix market metadata, live</span>
    </Link>
  );
}

/* ---------- Coverage ---------- */

function Coverage() {
  return (
    <section id="coverage" className={`page ${s.section}`} aria-labelledby="cov-h">
      <div className={s.centerHead}>
        <span className="eyebrow">Coverage</span>
        <h2 id="cov-h" className={s.h2}>
          Not just the Fed. <span className="dim">Every scheduled moment that moves a perp.</span>
        </h2>
      </div>
      <Suspense fallback={<div className={s.coverGrid} style={{ minHeight: 320 }} />}>
        <CoverageGrid />
      </Suspense>
    </section>
  );
}

async function CoverageGrid() {
  const now = await requestNow();
  const [view, upcoming] = await Promise.all([getMarketsView(now), getUpcoming(now)]);
  const earnings = view.rows.filter((r) => r.nextEarnings).sort((a, b) => a.nextEarnings!.date.localeCompare(b.nextEarnings!.date));
  const kalshi = kalshiShown();
  const cards = [
    {
      title: "Macro prints",
      count: `${upcoming.length} on the slate`,
      body: "Jobs report, CPI, the Fed decision and its press conference, with BLS and Fed sources on every row.",
      items: upcoming.slice(0, 3).map((e) => `${e.short} · ${fmtDayEt(e.at)}`),
      href: "/events",
    },
    {
      title: "Rates path",
      count: kalshi ? "Kalshi, live" : "Fed calendar",
      body: kalshi
        ? "What traders price for the next two Fed meetings and the year's cut count, next to what it does to your book."
        : "Every Fed decision and press conference on the slate, with what each one does to your book.",
      items: kalshi
        ? ["Fed decision, December", "Fed decision, January", "Rate cuts in 2026"]
        : upcoming.filter((e) => e.kind === "fomc").slice(0, 3).map((e) => `${e.short} · ${fmtDayEt(e.at)}${e.also ? ` · ${e.also.label}` : ""}`),
      href: kalshi ? "/markets/predictions" : "/events?k=macro",
    },
    {
      title: "Earnings",
      count: `${view.totals.equities.count} equity perps`,
      body: "Phoenix tags each stock perp's report date. Hold NVDA or AVGO and the print appears on your slate by itself.",
      items: earnings.slice(0, 3).map((r) => `${r.symbol} · ${fmtDayEt(`${r.nextEarnings!.date}T17:00:00Z`)}`),
      href: "/events?k=earnings",
    },
    {
      title: "Commodities and FX",
      count: `${view.totals.commodities.count + view.totals.fx.count} markets`,
      body: "Gold, silver, copper, oil, EUR, GBP and JPY perps move on the same US prints, often harder than crypto.",
      items: view.rows.filter((r) => r.assetClass === "commodities" || r.assetClass === "fx").slice(0, 3).map((r) => `${r.symbol} · ${fmtUsdCompact(r.oiUsd)} OI`),
      href: "/markets?c=commodities",
    },
    {
      title: "Crypto",
      count: `${view.totals.crypto.count} perps`,
      body: kalshi
        ? "SOL, BTC, ETH and the long tail, with Kalshi's hourly price ladders and monthly highs and lows as the market's own read."
        : "SOL, BTC, ETH and the long tail, each with its funding, open interest and the leverage that survives the next print.",
      items: view.rows.filter((r) => r.assetClass === "crypto").slice(0, 3).map((r) => `${r.symbol} · ${r.change24h !== null ? fmtMove(r.change24h, 1) : "—"} 24h`),
      href: "/markets?c=crypto",
    },
    {
      title: "Game day",
      count: kalshi ? "Odds live, plays next" : "Coming next",
      body: "NFL games and other outcome tokens on the same slate, with cash-out and odds-stop rules for the people who hold them.",
      items: [kalshi ? "NFL Week 14 lines from Kalshi" : "NFL games on the slate", "Cash out, hedge the other side", "Odds stop below a line"],
      href: kalshi ? "/markets/predictions" : "/events",
    },
  ];
  return (
    <div className={s.coverGrid}>
      {cards.map((c) => (
        <Link key={c.title} href={c.href} className={s.coverCard}>
          <span className={s.coverTop}>
            <h3>{c.title}</h3>
            <span className="tiny faint">{c.count}</span>
          </span>
          <p className="small muted">{c.body}</p>
          <ul className={s.coverItems}>
            {c.items.map((it) => (
              <li key={it} className="num tiny">
                {it}
              </li>
            ))}
          </ul>
        </Link>
      ))}
    </div>
  );
}

/* ---------- Who ---------- */

const WHO = [
  {
    who: "Active perp traders",
    detail: "$1,000 to $50,000 accounts, 10x or more, holding through macro prints.",
    gets: "The number before every print, and a Timeout that costs trading fees instead of a blown account.",
  },
  {
    who: "Small wallets",
    detail: "Typical consumer-app deposits are $30 to $60.",
    gets: "The same number, free, and the near-free Timeout. They are why a wallet wants this embedded.",
  },
  {
    who: "Prediction market traders",
    detail: "Holding outcome tokens on macro, elections and Sunday's games.",
    gets: "Live positions by event, with cash-out rules and an odds stop that sells below a line.",
  },
];

function Who() {
  return (
    <section id="who" className={`page ${s.section}`} aria-labelledby="who-h">
      <div className={s.split}>
        <div>
          <span className="eyebrow">Who it&apos;s for</span>
          <h2 id="who-h" className={s.h2} style={{ maxWidth: "26ch" }}>
            Built for the trader holding through the print. <span className="dim">Embeddable by the wallet they hold it in.</span>
          </h2>
        </div>
      </div>
      <div className={s.whoGrid}>
        {WHO.map((w) => (
          <div key={w.who} className={s.whoCard}>
            <h3>{w.who}</h3>
            <p className="small faint">{w.detail}</p>
            <p className="small">{w.gets}</p>
          </div>
        ))}
        <div className={`${s.whoCard} ${s.whoApi}`}>
          <h3>Wallets and venues</h3>
          <p className="small faint">Phoenix, Solflare and anyone with a perps tab.</p>
          <pre className={s.code}>
            <span className="faint">GET</span> /api/v1/wallet/<span className={s.codeVar}>{"{address}"}</span>
          </pre>
          <p className="small">Liq odds for every position and event, as JSON, cached and public.</p>
        </div>
      </div>
    </section>
  );
}

/* ---------- Final CTA ---------- */

function FinalCta() {
  return (
    <section className={`page ${s.section}`} aria-labelledby="cta-h">
      <div className={s.cta}>
        <h2 id="cta-h" className={s.h2}>
          Check your book <span className="dim">before the next print does.</span>
        </h2>
        <Suspense fallback={null}>
          <CtaCountdown />
        </Suspense>
        <div className="row wrap" style={{ "--gap": "10px", justifyContent: "center" } as React.CSSProperties}>
          <Link href="/today" className="btn btn-primary btn-lg">
            Open the app <Icon name="arrow" size={16} className="arrow" />
          </Link>
          <Link href="/w/demo?tour=1" className="btn btn-lg">
            Take the 30-second tour
          </Link>
        </div>
      </div>
    </section>
  );
}

async function CtaCountdown() {
  const now = await requestNow();
  const [next] = await getUpcoming(now);
  if (!next) return null;
  return (
    <p className={s.ctaCount}>
      {next.title} in <Countdown to={next.at} serverNow={now} className="num" /> ·{" "}
      <span className="faint">{fmtDayEt(next.at)}, {fmtEt(next.at)}</span>
    </p>
  );
}
