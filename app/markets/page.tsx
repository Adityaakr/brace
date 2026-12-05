import type { Metadata } from "next";
import { Suspense } from "react";
import { EventBand } from "../_components/markets/EventBand";
import { MarketsTable, type TRow } from "../_components/markets/MarketsTable";
import { Ticker } from "../_components/motion/Ticker";
import { SectionTabs } from "../_components/shell/SectionTabs";
import { getMarketsView } from "../_lib/catalog";
import { oddsAt } from "../_lib/eventrisk";
import { fmtAgo, fmtMove, fmtUsdCompact } from "../_lib/format";
import { requestNow } from "../_lib/time";
import s from "./markets.module.css";

export const metadata: Metadata = {
  title: "Markets",
  description: "Every Phoenix perp, live: price, 24h change, volume, open interest, funding, the next event that moves it and the liq odds a 20x position carries through it.",
};

const TABS = ["all", "watch", "crypto", "equities", "fx", "commodities", "event"] as const;
const SORTS = { oi: "oi", volume: "vol", change: "ch", price: "p", funding: "f8", event: "ev", risk: "risk", name: "s" } as const;

export default function MarketsPage({ searchParams }: PageProps<"/markets">) {
  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>Every Phoenix perp, live</h1>
          <p>Crypto, stocks, FX and commodities on one exchange and one margin account, each with the next event that moves it and what a 20x position risks through it.</p>
        </div>
      </header>
      <SectionTabs section="markets" path="/markets" />
      <Suspense fallback={<div style={{ minHeight: 196, marginBottom: 16 }} aria-busy="true" />}>
        <Band />
      </Suspense>
      <Suspense fallback={<div className="box" style={{ minHeight: 640 }} aria-busy="true" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** The next events that move these markets, with the crowd's odds: streams on its own so the table never waits on a prediction venue. */
async function Band() {
  return <EventBand now={await requestNow()} />;
}

async function Body({ searchParams }: { searchParams: PageProps<"/markets">["searchParams"] }) {
  const [now, sp] = await Promise.all([requestNow(), searchParams]);
  const view = await getMarketsView(now);
  const cls = typeof sp.class === "string" ? sp.class : typeof sp.c === "string" ? sp.c : "all";
  const tab = (TABS as readonly string[]).includes(cls) ? (cls as (typeof TABS)[number]) : cls === "earnings" ? "event" : "all";
  const sortKey = typeof sp.sort === "string" && sp.sort in SORTS ? SORTS[sp.sort as keyof typeof SORTS] : "oi";

  const rows: TRow[] = view.rows.map((r) => {
    // 20x, or the market's cap when it is lower (no one can open 20x on a 3x market).
    const o = r.eventRisk ? oddsAt(r.eventRisk, Math.min(20, r.maxLeverage)) : null;
    return {
      s: r.symbol,
      n: r.name,
      c: r.assetClass,
      ...(r.logoUri ? { logo: r.logoUri } : {}),
      ...(r.color ? { color: r.color } : {}),
      lev: r.maxLeverage,
      p: r.mark,
      ch: r.change24h,
      vol: Math.round(r.volume24hUsd),
      oi: Math.round(r.oiUsd),
      f8: r.fundingApr === null ? null : r.fundingApr / (365 * 3),
      ev: r.nextEvent ? { id: r.nextEvent.id, t: r.nextEvent.title, at: r.nextEvent.releaseAt } : null,
      risk: o ? Math.max(o.long, o.short) : null,
      safe: r.eventRisk ? Math.min(r.eventRisk.safeLeverage.long, r.eventRisk.safeLeverage.short) : null,
    };
  });
  const t = view.totals.all;
  const movers = view.rows.filter((r) => r.change24h !== null && r.volume24hUsd > 100_000);
  const up = movers.reduce<(typeof movers)[number] | null>((a, r) => (!a || r.change24h! > a.change24h! ? r : a), null);
  const down = movers.reduce<(typeof movers)[number] | null>((a, r) => (!a || r.change24h! < a.change24h! ? r : a), null);

  return (
    <>
      <dl className={s.strip}>
        <div>
          <dt>Open interest</dt>
          <dd className="num">
            <Ticker value={fmtUsdCompact(t.oiUsd)} />
          </dd>
        </div>
        <div>
          <dt>Volume 24h</dt>
          <dd className="num">
            <Ticker value={fmtUsdCompact(t.volume24hUsd)} />
          </dd>
        </div>
        <div>
          <dt>Markets</dt>
          <dd className="num">
            <Ticker value={String(t.count)} />
          </dd>
        </div>
        <div>
          <dt>Top gainer</dt>
          <dd className="num up">{up ? `${up.symbol} ${fmtMove(up.change24h!, 1)}` : "—"}</dd>
        </div>
        <div>
          <dt>Top loser</dt>
          <dd className="num down">{down ? `${down.symbol} ${fmtMove(down.change24h!, 1)}` : "—"}</dd>
        </div>
        <div>
          <dt>Stats</dt>
          <dd className="num">{view.statsAt ? fmtAgo(new Date(view.statsAt).toISOString(), now) : "unavailable"}</dd>
        </div>
      </dl>
      <MarketsTable rows={rows} now={now} initialTab={tab} initialSort={sortKey} />
    </>
  );
}
