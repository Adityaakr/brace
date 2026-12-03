import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Countdown } from "../_components/Countdown";
import { Icon } from "../_components/Icon";
import { ShareButton } from "../_components/ShareButton";
import { getBoard, getUpcoming } from "../_lib/data";
import { BAND_LABEL, fmtDayEt, fmtEt, fmtPct, fmtUsdCompact } from "../_lib/format";
import type { BoardStats, SlateEvent } from "../_lib/model";
import { requestNow } from "../_lib/time";
import s from "./board.module.css";

export const metadata: Metadata = {
  title: "Board",
  description: "How much Phoenix open interest carries liq odds above 25% into each scheduled print. Published before the event, scored after it.",
};

export default function BoardPage() {
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Board</span>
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
      <Suspense fallback={<div className="card" style={{ minHeight: 420 }} aria-busy="true" />}>
        <Body />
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
