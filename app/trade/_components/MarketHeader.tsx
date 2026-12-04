"use client";

import { useMemo } from "react";
import { compactUsd, fundingPct, px, relTime, signedPct, toNextHour } from "@/lib/terminal/format";
import { useSlice } from "@/lib/terminal/store";
import { bandOf, eventsFor } from "@/lib/terminal/risk";
import { fmtProb } from "../../_lib/format";
import { MarketLogo } from "../../_components/markets/MarketLogo";
import { useTerminal } from "./context";
import { MarketPicker } from "./MarketPicker";
import { useNow } from "./useNow";
import h from "./header.module.css";

/** Market strip: picker, live mark/oracle/24h/volume/OI/funding, and the next release that moves it. */
export function MarketHeader() {
  const { data, market, dp, events } = useTerminal();
  const t = useSlice(market.tick);
  const now = useNow(1000);
  const r = data.row;
  const next = useMemo(() => eventsFor(r.symbol, r.assetClass, events, now)[0] ?? null, [r.symbol, r.assetClass, events, now]);
  const risk = r.eventRisk && next && r.eventRisk.eventId === next.id ? r.eventRisk : null;
  const lev10 = risk?.odds.find((o) => o.leverage === 10) ?? risk?.odds[0] ?? null;
  const dir = t.change24h === null ? "" : t.change24h >= 0 ? h.up : h.down;

  return (
    <header className={h.bar}>
      <div className={h.ident}>
        <MarketLogo symbol={r.symbol} uri={r.logoUri} color={r.color} size={28} />
        <MarketPicker />
        <span className={h.lev} title={`Up to ${r.maxLeverage}x on Phoenix`}>
          {r.maxLeverage}x
        </span>
      </div>

      <dl className={h.stats}>
        <div className={h.markCell}>
          <dt>Mark</dt>
          <dd className={`${h.mark} ${dir}`} aria-live="off">
            {px(t.mark, dp)}
          </dd>
        </div>
        <div>
          <dt>Oracle</dt>
          <dd>{px(t.oracle, dp)}</dd>
        </div>
        <div>
          <dt>24h change</dt>
          <dd className={dir}>
            {t.mark !== null && t.prevDay ? `${t.mark - t.prevDay >= 0 ? "+" : "−"}${px(Math.abs(t.mark - t.prevDay), dp)} / ` : ""}
            {signedPct(t.change24h)}
          </dd>
        </div>
        <div>
          <dt>24h volume</dt>
          <dd>{compactUsd(t.volume24hUsd)}</dd>
        </div>
        <div>
          <dt>Open interest</dt>
          <dd>{t.openInterest !== null && t.mark ? compactUsd(t.openInterest * t.mark) : compactUsd(r.oiUsd)}</dd>
        </div>
        <div>
          <dt>Funding / countdown</dt>
          <dd>
            <span className={t.fundingHourly !== null && t.fundingHourly < 0 ? h.down : h.up}>{fundingPct(t.fundingHourly)}</span>
            <span className={h.dim}> / {toNextHour(now)}</span>
          </dd>
        </div>
      </dl>

      {next ? (
        <a className={h.event} href={`/e/${next.id}`} data-band={lev10 ? bandOf(lev10.long) : "calm"} title={next.title}>
          <span className={h.evDot} aria-hidden="true" />
          <span className={h.evBody}>
            <span className={h.evTitle}>
              Next: <strong>{next.short}</strong> <span className={h.dim}>{relTime(next.releaseAt, now)}</span>
            </span>
            {lev10 ? (
              <span className={h.evOdds}>
                10x liq odds through it · long {fmtProb(lev10.long)} · short {fmtProb(lev10.short)}
              </span>
            ) : (
              <span className={h.evOdds}>Moves {r.symbol}: priced in the ticket below</span>
            )}
          </span>
        </a>
      ) : (
        <span className={h.eventQuiet}>No scheduled release moves {r.symbol} in the next 30 days</span>
      )}
    </header>
  );
}
