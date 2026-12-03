import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Icon } from "../_components/Icon";
import { getReceipt, getSlate } from "../_lib/data";
import { fmtDayEt, fmtEt, fmtProb, fmtUsdCompact } from "../_lib/format";
import type { Receipt } from "../_lib/model";
import { requestNow } from "../_lib/time";
import s from "../board/board.module.css";

export const metadata: Metadata = {
  title: "Receipts",
  description: "After every print: what Brace quoted, how far price moved, and which liquidation levels were touched.",
};

export default function ReceiptsPage() {
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Receipts</span>
          <h1>
            Quoted before. <span className="dim">Checked after.</span>
          </h1>
          <p>
            Each receipt freezes the liq odds Brace published for every open Phoenix position before the release, then scores them against the real
            one-minute price path. Shareable, permanent, and the raw material of the{" "}
            <Link href="/calibration" className="link">
              accuracy record
            </Link>
            .
          </p>
        </div>
      </header>
      <Suspense fallback={<div className="card" style={{ minHeight: 360 }} aria-busy="true" />}>
        <Body />
      </Suspense>
    </div>
  );
}

const STATE_LABEL: Record<Receipt["state"], string> = { upcoming: "Upcoming", live: "In window", settled: "Settled" };

async function Body() {
  await requestNow();
  const events = [...(await getSlate())].sort((a, b) => b.at.localeCompare(a.at));
  const receipts = await Promise.all(events.map(async (e) => ({ e, r: await getReceipt(e.slug) })));
  return (
    <ol className={s.list}>
      {receipts.map(({ e, r }) => {
        const real = r && r.ok && !r.sample ? r.data : null;
        const sum = real?.summary;
        return (
          <li key={e.slug}>
            <Link href={`/r/${e.slug}`} className={`card ${s.row}`}>
              <span className={s.ev}>
                <span className={s.evTitle}>{e.title}</span>
                <span className="small faint num">
                  {fmtDayEt(e.at)} · {fmtEt(e.at)}
                </span>
              </span>
              <span className={s.fig}>
                <span className="chip" data-band={real?.state === "settled" ? "calm" : real?.state === "live" ? "critical" : undefined}>
                  {real ? STATE_LABEL[real.state] : "Awaiting snapshot"}
                </span>
              </span>
              {sum ? (
                <span className={s.bands}>
                  <span className="small">
                    <span className="num">{sum.positions}</span> positions quoted
                    {sum.oiUsd ? (
                      <>
                        {" "}
                        · <span className="num">{fmtUsdCompact(sum.oiUsd)}</span> open interest
                      </>
                    ) : null}
                  </span>
                  <span className="tiny faint">
                    Expected touches <span className="num">{sum.expectedTouches.toFixed(1)}</span>
                    {sum.touched !== null ? (
                      <>
                        {" "}
                        · touched <span className="num">{sum.touched}</span>
                      </>
                    ) : null}
                    {sum.brier !== null ? ` · Brier ${fmtProb(sum.brier)}` : ""}
                  </span>
                </span>
              ) : (
                <span className={s.pending}>
                  <span className="tiny faint">The snapshot is taken before the release; the receipt settles after the window closes.</span>
                </span>
              )}
              <Icon name="arrow" size={16} className={s.arrow} />
            </Link>
          </li>
        );
      })}
    </ol>
  );
}
