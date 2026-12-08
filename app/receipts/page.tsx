import type { Metadata } from "next";
import { SectionTabs } from "../_components/shell/SectionTabs";
import Link from "next/link";
import { Suspense } from "react";
import { Icon } from "../_components/Icon";
import { landedBeforeRelease } from "@/lib/receipts/commit-core";
import { getCommitment, getReceipt, getSlate } from "../_lib/data";
import { fmtBrier, fmtDayEt, fmtEt, fmtUsdCompact } from "../_lib/format";
import type { Receipt } from "../_lib/model";
import { requestNow } from "../_lib/time";
import s from "../board/board.module.css";

export const metadata: Metadata = {
  title: "Receipts",
  description: "After every print: what Brace Markets quoted, how far price moved, and which liquidation levels were touched.",
};

export default function ReceiptsPage() {
  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>Receipts</h1>
          <p>
            Before each release Brace freezes the liq odds of every open Phoenix position, then scores them against the real one-minute price path.
            Each receipt feeds the{" "}
            <Link href="/calibration" className="link">
              accuracy record
            </Link>
            .
          </p>
        </div>
      </header>
      <SectionTabs section="proof" path="/receipts" />
      <Suspense fallback={<div className="card" style={{ minHeight: 360 }} aria-busy="true" />}>
        <Body />
      </Suspense>
    </div>
  );
}

const STATE_LABEL: Record<Receipt["state"], string> = { upcoming: "Upcoming", live: "In window", settled: "Settled" };

async function Body() {
  const now = await requestNow();
  // The next two releases, then every past one, newest first (the slate itself runs to 2028).
  const all = await getSlate();
  const ahead = all.filter((e) => Date.parse(e.windowEnd) > now).slice(0, 2).reverse();
  const past = all.filter((e) => Date.parse(e.windowEnd) <= now).reverse();
  const events = [...ahead, ...past];
  const receipts = await Promise.all(
    events.map(async (e) => {
      const r = await getReceipt(e.slug);
      // Only events with frozen quotes can have a Solana commitment.
      const k = r && r.ok && r.data.lines.length ? await getCommitment(e.slug) : null;
      return { e, r, k };
    }),
  );
  return (
    <ol className={s.list}>
      {receipts.map(({ e, r, k }) => {
        const real = r && r.ok && r.data.lines.length ? r.data : null;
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
                  {real ? STATE_LABEL[real.state] : Date.parse(e.windowEnd) <= now ? "Not tracked" : "Awaiting snapshot"}
                </span>
                {k && landedBeforeRelease(k) ? (
                  <span className="chip" data-tone="accent" title="The frozen quotes' hash was written to Solana before the release">
                    On Solana
                  </span>
                ) : null}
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
                    {sum.brier !== null ? ` · Brier ${fmtBrier(sum.brier)}` : ""}
                  </span>
                </span>
              ) : (
                <span className={`${s.pending} ${s.one}`}>
                  <span className="tiny faint">
                    {Date.parse(e.windowEnd) <= now
                      ? "Released before Brace took snapshots: no quotes were frozen, so there is nothing to score."
                      : `Quotes freeze at ${fmtEt(new Date(Date.parse(e.at) - 3_600_000).toISOString())}, an hour before the release; scored when the window closes.`}
                  </span>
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
