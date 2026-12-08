import type { Metadata } from "next";
import { SectionTabs } from "../_components/shell/SectionTabs";
import Link from "next/link";
import { tradeHref } from "../_lib/links";
import { Suspense } from "react";
import { Countdown } from "../_components/Countdown";
import { Icon } from "../_components/Icon";
import { ShareButton } from "../_components/ShareButton";
import { MarketLogo } from "../_components/markets/MarketLogo";
import { getMarketsView, type MarketRow } from "../_lib/catalog";
import { getBoardView, getUpcoming, type BoardView } from "../_lib/data";
import { BAND_LABEL, band, fmtAgo, fmtDayEt, fmtEt, fmtLev, fmtPct, fmtProb, fmtUsdCompact } from "../_lib/format";
import type { SlateEvent } from "../_lib/model";
import { requestNow } from "../_lib/time";
import s from "./board.module.css";

export const metadata: Metadata = {
  title: "Liquidation board",
  description: "How much Phoenix open interest carries liq odds above 25% into each scheduled print. Published before the event, scored after it.",
};

export default function BoardPage() {
  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>Liquidation board</h1>
          <p>
            Open interest at risk into each release: Brace quotes every open Phoenix position before the print and publishes how much carries liq
            odds above 25%. The receipt says which levels were touched.
          </p>
        </div>
        <div className={s.share}>
          <ShareButton title="The Brace Markets board" text="How much Phoenix open interest is one print from liquidation" url="/board" label="Share the board" />
          {/* The same card the link unfurls to, as a file to post anywhere. */}
          <a className="btn btn-sm" href="/board/opengraph-image" download="brace-board.png" data-testid="board-image">
            Image
          </a>
        </div>
      </header>
      <SectionTabs section="markets" path="/board" />
      {/* The heat table's own height (14 rows: 1,184-1,259 px from 1440 to 390), so the snapshots below do not jump when it lands. */}
      <Suspense fallback={<div className="box" style={{ minHeight: 1184 }} aria-busy="true" />}>
        <Heat />
      </Suspense>
      <section className={s.snaps} aria-labelledby="snaps-h">
        <h2 id="snaps-h" className={s.snapsTitle}>
          Into each release: the live scan, then the published snapshot
        </h2>
        <Suspense fallback={<div className="box" style={{ minHeight: 300 }} aria-busy="true" />}>
          <Body />
        </Suspense>
      </section>
    </div>
  );
}

async function Body() {
  const now = await requestNow();
  const events = await getUpcoming(now);
  const boards = await Promise.all(events.map(async (e) => ({ e, v: await getBoardView(e.slug, now) })));
  if (!boards.length) return <p className="muted">No macro print scheduled in the next two weeks.</p>;
  return (
    <ol className={s.list}>
      {boards.map(({ e, v }) => (
        <BoardRow key={e.slug} e={e} view={v} now={now} />
      ))}
    </ol>
  );
}

function BoardRow({ e, view, now }: { e: SlateEvent; view: BoardView | null; now: number }) {
  const board = view?.stats ?? null;
  const total = board?.notional ?? 0;
  return (
    <li>
      <Link href={`/e/${e.slug}`} className={`card ${s.row}`}>
        <span className={s.ev}>
          <span className={s.evTitle}>{e.title}</span>
          <span className="small faint num">
            {fmtDayEt(e.at)} · {fmtEt(e.at)} · in <Countdown to={e.at} serverNow={now} />
          </span>
        </span>
        {board ? (
          <>
            <span className={s.fig}>
              <span className="num" data-band-text={board.notionalAbove25 ? "critical" : "calm"}>
                {board.notionalAbove25 > 0 ? fmtUsdCompact(board.notionalAbove25) : "$0"}
              </span>
              <span className="tiny faint">
                above 25% · {total ? fmtPct(board.notionalAbove25 / total, 0) : "0%"} of {fmtUsdCompact(total)}
              </span>
            </span>
            <span className={s.bands} aria-label="Open interest by liq-odds band">
              <span className={s.bar}>
                {board.bands.map((bd) => (
                  <span key={bd.band} data-band={bd.band} style={{ flexGrow: total ? bd.notional / total : 0 }} title={`${BAND_LABEL[bd.band]}: ${fmtUsdCompact(bd.notional)}`} />
                ))}
              </span>
              <span className="tiny faint">
                {board.wallets} wallets · {board.positions} positions
                {board.expectedLiquidations !== undefined ? ` · ${board.expectedLiquidations.toFixed(1)} liquidations expected` : ""}
                {" · "}
                <span data-testid="board-source">{view!.source === "live" ? `live scan ${fmtAgo(new Date(view!.at).toISOString(), now)}` : "published snapshot"}</span>
              </span>
            </span>
          </>
        ) : (
          <span className={s.pending}>
            <span className="small">Snapshot pending</span>
            <span className="tiny faint">No scan covers this release yet; the snapshot of every open position is published before the print.</span>
          </span>
        )}
        <Icon name="arrow" size={16} className={s.arrow} />
      </Link>
    </li>
  );
}

const HEAT_LEVS = [5, 10, 20] as const;

/**
 * Live, between snapshots: the biggest Phoenix markets by open interest, the
 * release that moves each one next, and Brace's isolated liq odds through it at
 * 5x, 10x and 20x, long and short. Same model as the board, per market instead
 * of per position, so it needs no trader-state sweep and refreshes with the markets.
 */
async function Heat() {
  const now = await requestNow();
  const view = await getMarketsView(now);
  const rows = view.rows
    .filter((r): r is MarketRow & { eventRisk: NonNullable<MarketRow["eventRisk"]>; nextEvent: NonNullable<MarketRow["nextEvent"]> } => !!r.eventRisk && !!r.nextEvent && r.oiUsd > 0)
    .sort((a, b) => b.oiUsd - a.oiUsd)
    .slice(0, 14);
  if (!rows.length) return null;
  const oi = rows.reduce((a, r) => a + r.oiUsd, 0);
  return (
    <section className="box" aria-labelledby="heat-h">
      <div className="box-head">
        <h2 id="heat-h">Where leverage breaks into the next release</h2>
        <span className="tiny faint">
          Live OI · modeled odds · {rows.length} largest markets · {fmtUsdCompact(oi)}
        </span>
      </div>
      <div>
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Market</th>
                <th scope="col" className="r">
                  Open interest
                </th>
                <th scope="col">Next release</th>
                {HEAT_LEVS.map((l) => (
                  <th key={l} scope="col" className="r">
                    {l}x long / short
                  </th>
                ))}
                <th scope="col" className="r">
                  Under 1% up to
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.symbol}>
                  <th scope="row">
                    <Link href={tradeHref(r.symbol)} className={s.mkt}>
                      <MarketLogo symbol={r.symbol} uri={r.logoUri} color={r.color} size={22} />
                      {r.symbol}
                    </Link>
                  </th>
                  <td className="r num">{fmtUsdCompact(r.oiUsd)}</td>
                  <td>
                    <span className="small">{r.nextEvent.title}</span>
                    <span className="tiny faint num" style={{ display: "block" }}>
                      {fmtDayEt(new Date(r.nextEvent.releaseAt).toISOString())}
                    </span>
                  </td>
                  {HEAT_LEVS.map((l) => {
                    const o = r.eventRisk.odds.find((x) => x.leverage === l);
                    return (
                      <td key={l} className="r">
                        {o ? (
                          <span className={s.pair}>
                            <span className="num" data-heat={band(o.long)}>
                              {fmtProb(o.long)}
                            </span>
                            <span className="num" data-heat={band(o.short)}>
                              {fmtProb(o.short)}
                            </span>
                          </span>
                        ) : (
                          <span className="faint">above max</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="r num">
                    {fmtLev(r.eventRisk.safeLeverage.long)} / {fmtLev(r.eventRisk.safeLeverage.short)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={`tiny faint ${s.heatFoot}`}>
          Modeled: a random walk at each market&apos;s volatility plus the release jump, over the 90-minute window. &ldquo;Under 1% up to&rdquo; is the highest leverage
          with liq odds at or under 1%. Source: Phoenix public API.
        </p>
      </div>
    </section>
  );
}
