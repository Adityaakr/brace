import type { Metadata } from "next";
import { SectionTabs } from "../../_components/shell/SectionTabs";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { BoardCard } from "../../_components/markets/BoardCard";
import { getPredictionsView, kalshiShown } from "../../_lib/catalog";
import { fmtAgo } from "../../_lib/format";
import { requestNow } from "../../_lib/time";
import s from "../markets.module.css";

export const metadata: Metadata = {
  title: "Prediction markets",
  description: "What Kalshi prices for the Fed path, inflation, jobs, crypto ranges and game day: the odds behind every event on Brace's slate.",
};

export default function PredictionsPage() {
  // The whole page is Kalshi prices: with public display off (KALSHI_PUBLIC_DISPLAY=0) it does not exist.
  if (!kalshiShown()) notFound();
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Markets</span>
          <h1>
            The odds behind the slate, <span className="dim">priced by traders.</span>
          </h1>
          <p>
            Kalshi lists contracts on the Fed decision, CPI, payrolls, crypto ranges and Sunday&apos;s games. Brace reads them as the market&apos;s view of
            how each event lands, and uses the event ones to size the move it models.
          </p>
        </div>
      </header>
      <SectionTabs section="markets" path="/markets/predictions" />
      <Suspense fallback={<div className="card" style={{ minHeight: 520 }} aria-busy="true" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const now = await requestNow();
  const view = await getPredictionsView();
  if (!view) {
    return (
      <div className="card card-pad">
        <h2 className="h3">Kalshi isn&apos;t answering right now</h2>
        <p className="small muted" style={{ marginTop: 6 }}>
          The board reads Kalshi&apos;s public API and keeps the last good copy for a minute. Try again shortly; nothing else on Brace depends on it.
        </p>
      </div>
    );
  }
  return (
    <div className="stack" style={{ "--gap": "36px" } as React.CSSProperties}>
      {view.groups.map((g) => (
        <section key={g.group} aria-labelledby={`g-${g.group}`} className="stack" style={{ "--gap": "14px" } as React.CSSProperties}>
          <h2 id={`g-${g.group}`} className="h3">
            {g.label}
          </h2>
          <div className={s.boardGrid}>
            {g.events.map((ev) => (
              <BoardCard key={ev.ticker} ev={ev} />
            ))}
          </div>
        </section>
      ))}
      <p className="tiny faint">
        Source: Kalshi public market data, read {fmtAgo(new Date(view.at).toISOString(), now)}. Prices are the mid of the best bid and ask, else the last
        trade. Brace shows these for information; buying them is subject to Kalshi&apos;s and DFlow&apos;s access rules.
        {view.missing.length ? ` Not loaded this time: ${view.missing.join(", ")}.` : ""}
      </p>
    </div>
  );
}
