import type { Metadata } from "next";
import { SectionTabs } from "../_components/shell/SectionTabs";
import Link from "next/link";
import { Suspense } from "react";
import { Countdown } from "../_components/Countdown";
import { Icon } from "../_components/Icon";
import { ShareButton } from "../_components/ShareButton";
import { MarketLogo } from "../_components/markets/MarketLogo";
import { getMarketsView, type MarketRow } from "../_lib/catalog";
import { getBoard, getUpcoming } from "../_lib/data";
import { BAND_LABEL, band, fmtDayEt, fmtEt, fmtLev, fmtPct, fmtProb, fmtUsdCompact } from "../_lib/format";
import type { BoardStats, SlateEvent } from "../_lib/model";
import { requestNow } from "../_lib/time";
import s from "./board.module.css";

export const metadata: Metadata = {
  title: "Liquidation board",
  description: "How much Phoenix open interest carries liq odds above 25% into each scheduled print. Published before the event, scored after it.",
};

export default function BoardPage() {
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Markets · liquidation board</span>
          <h1>
            Open interest at risk, <span className="dim">before the print.</span>
          </h1>
          <p>
            Before each release Brace quotes every open Phoenix position and publishes the total carrying liq odds above 25%. After the window, the
            receipt says which levels were actually touched.
          </p>
        </div>
        <ShareButton title="The Brace board" text="How much Phoenix open interest is one print from liquidation" label="Share the board" />
      </header>
      <SectionTabs section="markets" path="/board" />
      <Suspense fallback={<div className="card" style={{ minHeight: 420 }} aria-busy="true" />}>
        <Body />
      </Suspense>
      <Suspense fallback={<div className="card" style={{ minHeight: 520, marginTop: 56 }} aria-busy="true" />}>
        <Heat />
      </Suspense>
    </div>
  );
}

async function Body() {
  const now = await requestNow();
  const events = await getUpcoming(now);
  const boards = await Promise.all(events.map(async (e) => ({ e, b: await getBoard(e.slug) })));
  if (!boards.length) return <p className="muted">No macro print scheduled in the next two weeks.</p>;
  return (
    <ol className={s.list}>
      {boards.map(({ e, b }) => (
        <BoardRow key={e.slug} e={e} board={b && !b.sample ? b.data : null} now={now} />
      ))}
    </ol>
  );
}

function BoardRow({ e, board, now }: { e: SlateEvent; board: BoardStats | null; now: number }) {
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
                {fmtUsdCompact(board.notionalAbove25)}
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
              </span>
            </span>
          </>
        ) : (
          <span className={s.pending}>
            <span className="small">Snapshot pending</span>
            <span className="tiny faint">Published with the pre-print snapshot of every open position.</span>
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
    <section className={s.heat} aria-labelledby="heat-h">
      <div className={s.heatHead}>
        <span className="eyebrow">Live · between snapshots</span>
        <h2 id="heat-h" className={s.heatTitle}>
          Where leverage breaks into the next print
        </h2>
        <p className="muted">
          The {rows.length} largest Phoenix markets ({fmtUsdCompact(oi)} of open interest), the release that moves each one next, and the modeled odds an
          isolated position at each leverage is liquidated through it. Refreshes with the markets, every 30 seconds.
        </p>
      </div>
      <div className={`card ${s.heatCard}`}>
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
                  Safe leverage
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.symbol}>
                  <th scope="row">
                    <Link href={`/markets/${r.symbol}`} className={s.mkt}>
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
          Modeled: a random walk at each market&apos;s volatility plus the release jump, over the 90-minute window. Safe leverage is the highest with liq odds
          at or under 1%. Source: Phoenix public API.
        </p>
      </div>
    </section>
  );
}
