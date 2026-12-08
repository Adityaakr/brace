import { ROUND_WINDOWS, settlementLine, WINDOW_LABEL } from "@/lib/world/updown";
import { SourceBadge } from "../SourceBadge";
import s from "./rounds.module.css";

/**
 * The rounds card's own markup, empty, held while the live card streams in.
 * Same classes and text as WorldRounds, so it lays out to the same height at
 * every width (the tiles go side by side by container width, which a fixed
 * min-height could not follow): nothing below moves when the card lands.
 */
export function WorldRoundsWait({ asset, compact = false }: { asset: string; compact?: boolean }) {
  return (
    <section className={s.wrap} data-compact={compact ? "" : undefined} aria-busy="true" aria-label={`World ${asset} Up or Down, loading`}>
      <header className={s.head}>
        <h2 className={s.title}>
          <SourceBadge source="world" label="World" logoOnly /> <span>Trade on World</span>
          <span className={s.sub}>{asset} Up or Down</span>
        </h2>
        <span className={s.status}>Connecting…</span>
        <span className={`${s.out} tiny`}>
          <span className={s.exec}>Executes on World · settles on Solana in your wallet</span>
          <span className="small link" aria-hidden="true" style={{ visibility: "hidden" }}>
            world.xyz ↗
          </span>
        </span>
      </header>
      <ul className={s.grid} aria-hidden="true">
        {ROUND_WINDOWS.map((w) => (
          <li key={w} className={s.round}>
            <div className={s.roundIn}>
              <div className={s.rowTop}>
                <span className={s.win}>{WINDOW_LABEL[w]}</span>
                <span className={`${s.left} num`}>—</span>
              </div>
              <div className={s.track}>
                <span style={{ width: "0%" }} />
              </div>
              <p className={`${s.beat} small`}>
                Price to beat <strong className="num">—</strong>
              </p>
              <div className={s.odds}>
                <button type="button" className={s.up} disabled tabIndex={-1}>
                  <span>Up</span>
                  <span className="num">—</span>
                  <span className={`${s.px} num`}>—</span>
                </button>
                <button type="button" className={s.down} disabled tabIndex={-1}>
                  <span>Down</span>
                  <span className="num">—</span>
                  <span className={`${s.px} num`}>—</span>
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      <p className={`${s.foot} tiny faint`}>
        {settlementLine(asset)}. Up wins if the close is at or above the open.
        {compact ? null : (
          <>
            {" "}
            World is where this trades: you sign in your own wallet and World&apos;s Lander lands it on Solana. Brace&apos;s other odds (Jupiter, Polymarket, Hyperliquid)
            are data only.
          </>
        )}
      </p>
    </section>
  );
}
