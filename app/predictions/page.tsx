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
import { WorldBoard, type AlsoPriced } from "../_components/predictions/WorldBoard";
import { world } from "@/lib/world/client";
import { boardCardFor } from "@/lib/world/board";
import { WorldRoundsServer } from "../_components/world/WorldRoundsServer";
import { WorldRoundsWait } from "../_components/world/WorldRoundsWait";
import { fmtAgo, fmtUsdCompact } from "../_lib/format";
import { getPredictions, resolveGroups, type PredCard } from "../_lib/predictions";
import { questionTrends } from "../_lib/predtrends";
import { requestNow } from "../_lib/time";
import { getWorldBoard, type WorldBoardRead } from "../_lib/worldboard";
import x from "../_components/predictions/explorer.module.css";

export const metadata: Metadata = {
  title: "Prediction markets",
  description:
    "World's live prediction markets by category, its Up/Down rounds and its Fed market, traded in your own wallet. The same questions on Jupiter, Polymarket and Hyperliquid appear as odds data, next to the Phoenix perps each event moves and the liq odds through it.",
};

export default function PredictionsPage() {
  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>Prediction markets</h1>
          <p>
            World&apos;s live markets, its Up/Down rounds and its Fed market: priced from World&apos;s book, settled on Solana, signed in your own wallet. Where
            another venue prices the same question, its figure sits beside World&apos;s as odds data, and every question shows the Phoenix markets its event
            moves and the odds a leveraged position liquidates through it.
          </p>
        </div>
        <Link href="/events" className="btn btn-sm">
          The event calendar →
        </Link>
      </header>
      <Suspense fallback={<div className="box" style={{ minHeight: 720 }} aria-busy="true" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const now = await requestNow();
  const [view, board] = await Promise.all([getPredictions(now), getWorldBoard(now)]);
  if (!view || !view.sections.length) {
    return (
      <>
        <WorldFirst board={board} now={now} also={new Map()} />
        <div className="box card-pad">
          <h2 className="h3">The other venues&apos; odds aren&apos;t answering right now</h2>
          <p className="small muted" style={{ marginTop: 6 }}>
            Next to World, Brace reads Jupiter, Polymarket and Hyperliquid&apos;s public APIs as odds data and keeps the last good copy for a minute. Nothing here is
            estimated: when no venue answers, the page says so. The <Link href="/events">event calendar</Link> and every <Link href="/trade/SOL">liq odds number</Link>{" "}
            still work.
          </p>
        </div>
      </>
    );
  }
  const all = view.sections.flatMap((x) => x.cards);
  // Price history streams in its own boundaries (the lead's chart and 24 h change, then the list's
  // thirty-odd reads), so a cold history cache never holds the lead back. Each read is cached per
  // token for five minutes across visitors and waits at most 2.5 s.
  const asOf = new Date(view.asOf).toISOString();
  const topics = view.sections.map((sec) => ({ topic: sec.topic, label: sec.label, count: sec.cards.length }));
  // The same question on another venue, for the World cards' "also priced on" line.
  const also: AlsoPriced = new Map(all.map((c) => [c.key, { source: c.lead.source, headline: c.lead.headline, url: c.lead.url, closesAt: c.closesAt }]));
  const worldLead = board.state === "ok" && view.next ? boardCardFor(board.sections, view.next.key, view.next.closesAt) : null;
  const worldKeys = new Set(board.state === "ok" ? board.sections.flatMap((s) => s.cards.flatMap((c) => (c.topic ? [c.topic] : []))) : []);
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
          <dt>Also priced on</dt>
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

      <WorldFirst board={board} now={now} also={also} />

      {view.next ? (
        <section className={x.lead} aria-label="Next to resolve">
          <Featured
            c={view.next}
            world={worldLead}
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
          <ReaderPanel groups={resolveGroups(all, now, { skip: view.next.id, limit: 10 })} now={now} />
        </section>
      ) : null}

      <section id="questions" className={x.all} aria-labelledby="all-h">
        <div className={`${x.allHead} ${x.otherHead}`}>
          <div>
            <span className={x.otherKick}>Odds data · read only</span>
            <h2 id="all-h">Also priced on other venues</h2>
          </div>
          <p>
            What Jupiter, Polymarket and Hyperliquid price for the events that move Phoenix perps. Brace does not trade there. Filter, search or sort; open a row for
            every outcome, venue and perp.
          </p>
        </div>
        <Suspense fallback={<div className={x.listWait} aria-busy="true" />}>
          <AllQuestions all={all} now={now} topics={topics} worldKeys={worldKeys} />
        </Suspense>
      </section>

      <p className={x.foot}>
        Prices on World are the mid of World&apos;s book, read through Brace&apos;s server. Odds data (read only, not where you trade):{" "}
        <SourceList items={view.sources.filter((v) => v.enabled).map((v) => ({ source: v.source, label: SOURCE_LABEL[v.source] }))} />
        . Mid of bid and ask, renormalised across exclusive outcomes. 24 h change and the week&apos;s line follow Polymarket&apos;s price history (Jupiter re-serves the same books); other sources keep none. Trades happen on World and Phoenix. Read{" "}
        {fmtAgo(asOf, now)}.
      </p>
    </>
  );
}

/** Every question with its 24 h change and week line; streams after the lead on a cold cache. */
async function AllQuestions({
  all,
  now,
  topics,
  worldKeys,
}: {
  all: PredCard[];
  now: number;
  topics: { topic: string; label: string; count: number }[];
  /** Catalog keys World also lists: those rows lead with World's mark. */
  worldKeys: Set<string>;
}) {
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
      node: <QuestionRow c={c} now={now} trend={t} onWorld={worldKeys.has(c.key)} />,
    };
  });
  return <QuestionExplorer rows={rows} topics={topics} />;
}

/**
 * World first: its live Up/Down rounds (traded here), then its markets by
 * category. Each slot holds the height of what lands in it, so the lead below
 * does not jump.
 */
function WorldFirst({ board, now, also }: { board: WorldBoardRead; now: number; also: AlsoPriced }) {
  return (
    <>
      <div style={{ marginBottom: 16 }}>
        <Suspense fallback={world().configured ? <WorldRoundsWait asset="SOL" /> : null}>
          <WorldRoundsServer asset="SOL" />
        </Suspense>
      </div>
      <WorldBoard read={board} now={now} also={also} />
    </>
  );
}
