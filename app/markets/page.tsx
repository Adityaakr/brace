import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { MarketLogo } from "../_components/markets/MarketLogo";
import { RowFilter } from "../_components/markets/RowFilter";
import { CLASS_LABEL, getMarketsView, type MarketRow } from "../_lib/catalog";
import { getUpcoming } from "../_lib/data";
import { fmtAgo, fmtDayEt, fmtMove, fmtPct, fmtPrice, fmtUsdCompact } from "../_lib/format";
import { requestNow } from "../_lib/time";
import type { AssetClass } from "@/lib/types";
import { MarketsTabs } from "./MarketsTabs";
import s from "./markets.module.css";

export const metadata: Metadata = {
  title: "Markets",
  description: "Every Phoenix perp, live: crypto, equities, commodities and FX with price, 24h change, open interest, volume and funding.",
};

const CLASSES: AssetClass[] = ["crypto", "equities", "commodities", "fx"];

export default function MarketsPage({ searchParams }: PageProps<"/markets">) {
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Markets</span>
          <h1>
            Every Phoenix perp, <span className="dim">live.</span>
          </h1>
          <p>Crypto, equities, commodities and FX on one exchange, one margin account. Prices, open interest and funding refresh every 30 seconds.</p>
        </div>
        <MarketsTabs active="perps" />
      </header>
      <Suspense fallback={<MarketsSkeleton />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: PageProps<"/markets">["searchParams"] }) {
  const [now, sp] = await Promise.all([requestNow(), searchParams]);
  const cls = typeof sp.c === "string" && (CLASSES as string[]).includes(sp.c) ? (sp.c as AssetClass) : null;
  const [view, upcoming] = await Promise.all([getMarketsView(now), getUpcoming(now)]);
  const rows = cls ? view.rows.filter((r) => r.assetClass === cls) : view.rows;
  const t = view.totals[cls ?? "all"];
  const movers = rows.filter((r) => r.change24h !== null && r.oiUsd > 0);
  const up = movers.reduce<MarketRow | null>((a, r) => (!a || r.change24h! > a.change24h! ? r : a), null);
  const down = movers.reduce<MarketRow | null>((a, r) => (!a || r.change24h! < a.change24h! ? r : a), null);
  const next = upcoming[0];

  return (
    <div className="stack" style={{ "--gap": "20px" } as React.CSSProperties}>
      <dl className="stats">
        <div className="stat">
          <dt>Open interest</dt>
          <dd>{fmtUsdCompact(t.oiUsd)}</dd>
          <span className="stat-sub">{t.count} markets</span>
        </div>
        <div className="stat">
          <dt>24h volume</dt>
          <dd>{fmtUsdCompact(t.volume24hUsd)}</dd>
          <span className="stat-sub">{view.statsAt ? `as of ${fmtAgo(new Date(view.statsAt).toISOString(), now)}` : "live stats unavailable"}</span>
        </div>
        <div className="stat">
          <dt>Top gainer</dt>
          <dd className={up && up.change24h! >= 0 ? "up" : undefined}>{up ? `${up.symbol} ${fmtMove(up.change24h!, 1)}` : "—"}</dd>
          <span className="stat-sub">24h, markets with open interest</span>
        </div>
        <div className="stat">
          <dt>Top loser</dt>
          <dd className={down && down.change24h! < 0 ? "down" : undefined}>{down ? `${down.symbol} ${fmtMove(down.change24h!, 1)}` : "—"}</dd>
          <span className="stat-sub">24h, markets with open interest</span>
        </div>
      </dl>

      {next ? (
        <Link href={`/e/${next.slug}`} className={s.notice}>
          <span className="live-dot" aria-hidden="true" />
          <span>
            Every market below reprices on <strong>{next.phrase}</strong>, {fmtDayEt(next.at)}. See what it does to a book
          </span>
          <span className={s.noticeArrow} aria-hidden="true">
            →
          </span>
        </Link>
      ) : null}

      <div className={s.toolbar}>
        <nav className="seg" aria-label="Asset class">
          <Link href="/markets" aria-current={!cls ? "page" : undefined} scroll={false}>
            All <span className="num faint">{view.totals.all.count}</span>
          </Link>
          {CLASSES.map((c) => (
            <Link key={c} href={`/markets?c=${c}`} aria-current={cls === c ? "page" : undefined} scroll={false}>
              {CLASS_LABEL[c]} <span className="num faint">{view.totals[c].count}</span>
            </Link>
          ))}
        </nav>
        <RowFilter target="markets-table" placeholder="Filter by symbol or name" />
      </div>

      <div className={`card ${s.tableCard}`}>
        <div className="table-scroll">
          <table className={`table ${s.table}`} id="markets-table">
            <thead>
              <tr>
                <th scope="col">Market</th>
                <th scope="col" className="r">
                  Price
                </th>
                <th scope="col" className="r">
                  24h
                </th>
                <th scope="col" className="r">
                  Open interest
                </th>
                <th scope="col" className={`r ${s.wide}`}>
                  24h volume
                </th>
                <th scope="col" className={`r ${s.wide}`}>
                  Funding APR
                </th>
                <th scope="col" className={`r ${s.wide}`}>
                  Max lev.
                </th>
                <th scope="col" className={s.wide}>
                  Next event
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <Row key={r.symbol} r={r} maxOi={rows[0]?.oiUsd ?? 1} showClass={!cls} macro={next ? `${next.short} · ${fmtDayEt(next.at).replace(/,.*/, "")}` : null} />
              ))}
            </tbody>
          </table>
          <p id="markets-table-empty" className={`small muted ${s.empty}`} hidden>
            No market matches that filter.
          </p>
        </div>
      </div>
      <p className="tiny faint">
        Source: Phoenix public API (<span className="num">/v1/markets/stats/latest</span>, <span className="num">/v1/view/exchange/markets</span>). Open
        interest is one side, at mark. Earnings dates come from Phoenix market metadata.
      </p>
    </div>
  );
}

function Row({ r, maxOi, showClass, macro }: { r: MarketRow; maxOi: number; showClass: boolean; macro: string | null }) {
  const ch = r.change24h;
  return (
    <tr data-q={`${r.symbol} ${r.name}`.toLowerCase()}>
      <th scope="row">
        <span className={s.market}>
          <MarketLogo symbol={r.symbol} uri={r.logoUri} color={r.color} />
          <span className={s.marketText}>
            <span className={s.sym}>{r.symbol}</span>
            <span className={s.name}>
              {r.name}
              {showClass ? <span className={s.cls}> · {r.assetClass === "fx" ? "FX" : r.assetClass}</span> : null}
            </span>
          </span>
        </span>
      </th>
      <td className="r num">{r.mark !== null ? fmtPrice(r.mark) : "—"}</td>
      <td className={`r num ${ch === null ? "faint" : ch >= 0 ? "up" : "down"}`}>{ch === null ? "—" : fmtMove(ch, 2)}</td>
      <td className="r">
        <span className={s.oi}>
          <span className="num">{r.oiUsd ? fmtUsdCompact(r.oiUsd) : "—"}</span>
          <span className={s.oiBar} aria-hidden="true">
            <span style={{ width: `${Math.max(2, Math.sqrt(r.oiUsd / Math.max(1, maxOi)) * 100)}%` }} />
          </span>
        </span>
      </td>
      <td className={`r num ${s.wide}`}>{r.volume24hUsd ? fmtUsdCompact(r.volume24hUsd) : "—"}</td>
      <td className={`r num ${s.wide} ${r.fundingApr === null ? "faint" : r.fundingApr >= 0 ? "" : "down"}`}>
        {r.fundingApr === null ? "—" : fmtPct(r.fundingApr, 1)}
      </td>
      <td className={`r num ${s.wide}`}>{r.maxLeverage}x</td>
      <td className={s.wide}>
        {r.nextEarnings ? (
          <Link href={`/e/earnings-${r.symbol.toLowerCase()}-${r.nextEarnings.date}`} className="chip" data-tone="accent">
            Earnings {fmtDayEt(`${r.nextEarnings.date}T17:00:00Z`).replace(/^\w+, /, "")}
          </Link>
        ) : (
          <span className="faint small">{macro ?? "—"}</span>
        )}
      </td>
    </tr>
  );
}

function MarketsSkeleton() {
  return (
    <div className="stack" style={{ "--gap": "20px" } as React.CSSProperties} aria-busy="true">
      <div className="stats" style={{ minHeight: 96 }} />
      <div className="card" style={{ minHeight: 640 }} />
    </div>
  );
}
