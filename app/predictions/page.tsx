import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { SOURCE_LABEL, TOPIC_LABEL } from "@/lib/crowd/types";
import { SourceBadge, SourceList } from "../_components/SourceBadge";
import { ChartWait, Featured, LeadChart, LeadDelta } from "../_components/predictions/Featured";
import { QuestionExplorer, type ExplorerRow } from "../_components/predictions/QuestionExplorer";
import { QuestionRow } from "../_components/predictions/QuestionRow";
import { ReaderPanel } from "../_components/predictions/ReaderPanel";
import { Ticker } from "../_components/motion/Ticker";
import { SectionTabs } from "../_components/shell/SectionTabs";
import { nextWorldEventId, WorldOddsStrip } from "../_components/world/WorldOdds";
import { world } from "@/lib/world/client";
import { WorldRoundsServer } from "../_components/world/WorldRoundsServer";
import { fmtAgo, fmtUsdCompact } from "../_lib/format";
import { getPredictions, resolveGroups, type PredCard } from "../_lib/predictions";
import { questionTrends } from "../_lib/predtrends";
import { requestNow } from "../_lib/time";
import x from "../_components/predictions/explorer.module.css";

export const metadata: Metadata = {
  title: "Prediction markets",
  description:
    "Trade World's live Up/Down rounds and Fed market, with the crowd's odds from Jupiter, Polymarket, Hyperliquid and Kalshi as data, next to the Phoenix perps each event moves and the liq odds through it.",
};

export default function PredictionsPage() {
  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>Prediction markets</h1>
          <p>
            Trade on World: its live Up/Down rounds and its Fed market, signed in your own wallet. Below, what the crowd prices for every event that moves a Phoenix perp,
            read as odds data from Jupiter (Polymarket&apos;s books on Solana), Polymarket, Hyperliquid and Kalshi. Each question sits next to the Phoenix markets its event
            moves and the odds a leveraged position liquidates through it.
          </p>
        </div>
        <Link href="/events" className="btn btn-sm">
          The event calendar →
        </Link>
      </header>
      <SectionTabs section="predictions" path="/predictions" />
      <Suspense fallback={<div className="box" style={{ minHeight: 720 }} aria-busy="true" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const now = await requestNow();
  const view = await getPredictions(now);
  if (!view || !view.sections.length) {
    return (
      <div className="box card-pad">
        <h2 className="h3">The odds sources aren&apos;t answering right now</h2>
        <p className="small muted" style={{ marginTop: 6 }}>
          Brace reads Jupiter, Polymarket, Hyperliquid and Kalshi&apos;s public APIs for odds and keeps the last good copy for a minute. Nothing here is estimated: when no venue answers, the
          page says so. The <Link href="/events">event calendar</Link> and every <Link href="/trade/SOL">liq odds number</Link> still work.
        </p>
      </div>
    );
  }
  const all = view.sections.flatMap((x) => x.cards);
  // Price history streams in its own boundaries (the lead's chart and 24 h change, then the list's
  // thirty-odd reads), so a cold history cache never holds the lead back. Each read is cached per
  // token for five minutes across visitors and waits at most 2.5 s.
  const asOf = new Date(view.asOf).toISOString();
  const kalshiOff = !view.sources.some((v) => v.source === "kalshi" && v.enabled);
  const topics = view.sections.map((sec) => ({ topic: sec.topic, label: sec.label, count: sec.cards.length }));
  return (
    <>
      <dl className={x.strip}>
        <div>
          <dt>Questions live</dt>
          <dd className="num">
            <Ticker value={String(view.totals.questions)} on="load" />
          </dd>
        </div>
        <div>
          <dt>Traded on them</dt>
          <dd className="num">
            <Ticker value={fmtUsdCompact(view.totals.volumeUsd)} on="load" />
          </dd>
        </div>
        <div>
          <dt>Last 24 h</dt>
          <dd className="num">{view.totals.volume24hUsd > 0 ? <Ticker value={fmtUsdCompact(view.totals.volume24hUsd)} on="load" /> : "—"}</dd>
        </div>
        <div>
          <dt>Trade on</dt>
          <dd>
            <span className={x.venue}>
              <SourceBadge source="world" label="World" />
            </span>
            <span className={x.venue}>
              <SourceBadge source="phoenix" label="Phoenix" />
            </span>
          </dd>
        </div>
        <div>
          <dt>Odds from</dt>
          <dd className={x.oddsFrom}>
            {view.sources.map((v) => (
              <span key={v.source} className={x.src} data-on={v.enabled ? "" : undefined} title={v.note ?? (v.enabled ? undefined : `${v.label} is off on this deployment`)}>
                <SourceBadge source={v.source} label={v.label} />
              </span>
            ))}
          </dd>
        </div>
        <div>
          <dt>Read</dt>
          <dd>
            <time dateTime={asOf}>{fmtAgo(asOf, now)}</time> <span className={x.dim}>· every minute</span>
          </dd>
        </div>
      </dl>

      {/* World first: where Brace trades. The odds below are data. */}
      <div className="stack" style={{ "--gap": "12px", marginBottom: 16 } as React.CSSProperties}>
        {/* Each slot holds the height of what lands in it, so the lead below does not jump (CLS 0.12 live). */}
        <Suspense fallback={world().configured ? <div className={x.worldRoundsWait} aria-busy="true" /> : null}>
          <WorldRoundsServer asset="SOL" />
        </Suspense>
        <Suspense fallback={nextWorldEventId(now) ? <div className={x.worldStripWait} aria-busy="true" /> : null}>
          <WorldOddsStrip now={now} />
        </Suspense>
      </div>

      {view.next ? (
        <section className={x.lead} aria-label="Next to resolve">
          <Featured
            c={view.next}
            now={now}
            perps={view.nextPerps}
            chart={
              <Suspense fallback={<ChartWait />}>
                <LeadChart c={view.next} />
              </Suspense>
            }
            delta={
              <Suspense fallback={null}>
                <LeadDelta c={view.next} />
              </Suspense>
            }
          />
          <ReaderPanel groups={resolveGroups(all, now, { skip: view.next.id, limit: 10 })} now={now} kalshiOff={kalshiOff} />
        </section>
      ) : null}

      <section id="questions" className={x.all} aria-labelledby="all-h">
        <div className={x.allHead}>
          <h2 id="all-h">Every question</h2>
          <p>Filter by topic, search, or sort by volume and the day&apos;s move. Open a row for every outcome, venue and perp.</p>
        </div>
        <Suspense fallback={<div className={x.listWait} aria-busy="true" />}>
          <AllQuestions all={all} now={now} topics={topics} />
        </Suspense>
      </section>

      <p className={x.foot}>
        Odds data (read only, not where you trade):{" "}
        <SourceList items={view.sources.filter((v) => v.enabled).map((v) => ({ source: v.source, label: SOURCE_LABEL[v.source] }))} />
        . Mid of bid and ask, renormalised across exclusive outcomes. 24 h change and the week&apos;s line follow Polymarket&apos;s price history (Jupiter re-serves the same books); other sources keep none. Trades happen on World and Phoenix. Read{" "}
        {fmtAgo(asOf, now)}.
      </p>
    </>
  );
}

/** Every question with its 24 h change and week line; streams after the lead on a cold cache. */
async function AllQuestions({ all, now, topics }: { all: PredCard[]; now: number; topics: { topic: string; label: string; count: number }[] }) {
  const trends = await questionTrends(all);
  const rows: ExplorerRow[] = all.map((c) => {
    const t = trends[c.id] ?? null;
    return {
      id: c.id,
      topic: c.topic,
      text: [c.title, c.lead.headline, TOPIC_LABEL[c.topic], ...c.outcomes.map((o) => o.label), ...c.markets.map((m) => m.symbol)].join(" ").toLowerCase(),
      closesAt: c.closesAt,
      volume: c.lead.volumeUsd ?? 0,
      move: t?.change24h != null ? Math.abs(t.change24h) : -1,
      node: <QuestionRow c={c} now={now} trend={t} />,
    };
  });
  return <QuestionExplorer rows={rows} topics={topics} />;
}
