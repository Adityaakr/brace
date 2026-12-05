import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { SOURCE_LABEL, TOPIC_LABEL } from "@/lib/crowd/types";
import { Countdown } from "../_components/Countdown";
import { SourceBadge, SourceList } from "../_components/SourceBadge";
import { PredictionCard } from "../_components/predictions/PredictionCard";
import { SectionTabs } from "../_components/shell/SectionTabs";
import { fmtAgo, fmtUsdCompact } from "../_lib/format";
import { getPredictions } from "../_lib/predictions";
import { requestNow } from "../_lib/time";
import s from "../_components/predictions/predictions.module.css";

export const metadata: Metadata = {
  title: "Prediction markets",
  description:
    "What Polymarket, Hyperliquid and Kalshi price for the Fed, inflation, jobs, central banks, crypto price targets, earnings and politics, next to the Phoenix perps each event moves and the liq odds through it.",
};

export default function PredictionsPage() {
  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>Prediction markets</h1>
          <p>
            What the crowd prices for every event that moves a perp, live from Polymarket, Hyperliquid and Kalshi. Each question sits next to the Phoenix markets its event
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
        <h2 className="h3">The prediction venues aren&apos;t answering right now</h2>
        <p className="small muted" style={{ marginTop: 6 }}>
          Brace reads Polymarket, Hyperliquid and Kalshi&apos;s public APIs and keeps the last good copy for a minute. Nothing here is estimated: when no venue answers, the
          page says so. The <Link href="/events">event calendar</Link> and every <Link href="/trade/SOL">liq odds number</Link> still work.
        </p>
      </div>
    );
  }
  const asOf = new Date(view.asOf).toISOString();
  const soon = view.sections
    .flatMap((x) => x.cards)
    .filter((c) => c.closesAt !== null && c.closesAt > now && c.id !== view.next?.id)
    .sort((a, b) => a.closesAt! - b.closesAt!)
    .slice(0, 5);
  return (
    <>
      <dl className={s.strip}>
        <div>
          <dt>Questions live</dt>
          <dd className="num">{view.totals.questions}</dd>
        </div>
        <div>
          <dt>Venues</dt>
          <dd>
            {view.sources.map((v) => (
              <span key={v.source} className={s.src} data-on={v.enabled ? "" : undefined} title={v.note ?? (v.enabled ? undefined : `${v.label} is off on this deployment`)}>
                <SourceBadge source={v.source} label={v.label} />
              </span>
            ))}
          </dd>
        </div>
        <div>
          <dt>Traded on these questions</dt>
          <dd className="num">{fmtUsdCompact(view.totals.volumeUsd)}</dd>
        </div>
        <div>
          <dt>Read</dt>
          <dd>
            <time dateTime={asOf}>{fmtAgo(asOf, now)}</time> <span className={s.dim}>· every minute</span>
          </dd>
        </div>
      </dl>

      <nav className={s.topics} aria-label="Topics">
        {view.sections.map((sec) => (
          <a key={sec.topic} href={`#t-${sec.topic}`}>
            {TOPIC_LABEL[sec.topic]} <span className={s.dim}>{sec.cards.length}</span>
          </a>
        ))}
      </nav>

      {view.next ? (
        <section className={s.leadWrap} aria-label="Next to resolve">
          <PredictionCard c={view.next} now={now} lead />
          <div className={`box ${s.explain}`}>
            <h2 className={s.explainH}>Why a perp trader reads this</h2>
            <p>
              A leveraged position does not care what the print is. It cares how far the price jumps in the minute after. The crowd&apos;s odds say how likely a
              surprise is; Brace turns the typical jump into the odds your position liquidates through it.
            </p>
            <ol className={s.steps}>
              <li>
                <b>Read the crowd.</b> A lopsided book (Fed hold at 95%) means little surprise is left; a flat one means a big move either way.
              </li>
              <li>
                <b>Check the perps it moves.</b> Each card lists the Phoenix markets with the most money on the line and their liq odds at 20x.
              </li>
              <li>
                <b>Size before the print.</b> Open the terminal: the ticket prices your exact leverage through this event, and the chart marks when it lands.
              </li>
            </ol>
            {soon.length ? (
              <div>
                <h3 className={s.soonH}>Resolving next</h3>
                <ol className={s.soon}>
                  {soon.map((c) => (
                    <li key={c.id}>
                      <a href={`#t-${c.topic}`}>
                        <span className={s.soonTitle}>{c.title}</span>
                        <span className={s.soonHead}>{c.lead.headline}</span>
                      </a>
                      <Countdown to={new Date(c.closesAt!).toISOString()} serverNow={now} className={`num ${s.soonCd}`} />
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
            <p className={s.dim}>
              Quotes are read-only mids of each venue&apos;s public book. {view.sources.some((v) => v.source === "kalshi" && v.enabled) ? "" : "Kalshi prices are hidden on this deployment. "}
              Brace does not route orders to prediction markets from this page.
            </p>
          </div>
        </section>
      ) : null}

      {view.sections.map((sec) => (
        <section key={sec.topic} id={`t-${sec.topic}`} className={s.section} aria-labelledby={`h-${sec.topic}`}>
          <h2 id={`h-${sec.topic}`} className={s.sectionH}>
            {sec.label}
            <span className={s.dim}>
              {" "}
              · {sec.cards.length} {sec.cards.length === 1 ? "question" : "questions"}
            </span>
          </h2>
          <div className={s.grid}>
            {sec.cards.map((c) => (
              <PredictionCard key={c.id} c={c} now={now} />
            ))}
          </div>
        </section>
      ))}
      <p className={s.foot}>
        Sources:{" "}
        <SourceList items={view.sources.filter((v) => v.enabled).map((v) => ({ source: v.source, label: SOURCE_LABEL[v.source] }))} />
        . Mid of bid and ask, renormalised across exclusive outcomes. Read {fmtAgo(asOf, now)}.
      </p>
    </>
  );
}
