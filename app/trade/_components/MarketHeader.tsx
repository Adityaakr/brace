"use client";

import { compactUsd, fundingPct, px, signedPct, toNextHour } from "@/lib/terminal/format";
import { useSlice } from "@/lib/terminal/store";
import { MarketLogo } from "../../_components/markets/MarketLogo";
import { SourceBadge } from "../../_components/SourceBadge";
import { useTerminal } from "./context";
import { MarketPicker } from "./MarketPicker";
import { useNow } from "./useNow";
import h from "./header.module.css";

/**
 * Market strip: picker, live mark/oracle/24h/volume/OI/funding, and where the
 * order executes. The events that move the market, the crowd's odds and the
 * liq odds through each sit in Brace's event deck right above it.
 */
export function MarketHeader() {
  const { data, market, dp } = useTerminal();
  const t = useSlice(market.tick);
  const now = useNow(1000);
  const r = data.row;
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

      <a className={h.venue} href="https://phoenix.trade" target="_blank" rel="noreferrer" title="Orders are built and simulated by Brace, signed in your wallet and executed on Phoenix's on-chain order book">
        Executes on <SourceBadge source="phoenix" />
        <span className={h.dim}>
          {" "}
          · <SourceBadge source="solana" />
        </span>
      </a>
    </header>
  );
}
