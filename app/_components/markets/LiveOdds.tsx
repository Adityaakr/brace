import { cachedEventCrowd } from "@/lib/crowd/cached";
import { SOURCE_LABEL, type CrowdMarket } from "@/lib/crowd/types";
import { liveEventOdds } from "@/lib/markets/cached";
import type { EventOdds, EventOutcome } from "@/lib/markets/types";
import type { EventKind } from "@/lib/types";
import { fmtProb } from "../../_lib/format";
import { SourceBadge } from "../SourceBadge";
import s from "./LiveOdds.module.css";

/**
 * What the prediction market prices for this event, live from the venue's
 * public board (cached 15 s across all visitors). Read-only: nothing here is
 * purchasable through Brace.
 */
export async function LiveOdds({ id, kind, releaseAt }: { id: string; kind: EventKind; releaseAt: number }) {
  const odds = await liveEventOdds(id, kind, releaseAt);
  if (!odds) {
    // Kalshi off (KALSHI_PUBLIC_DISPLAY=0) or silent: fall back to Polymarket / Hyperliquid.
    const [crowd] = await cachedEventCrowd(kind, releaseAt, "best");
    if (crowd) return <CrowdOdds m={crowd} />;
    return <p className="muted small">No prediction market lists this release yet. The odds below are modeled.</p>;
  }
  const rows = visibleOutcomes(odds);
  const max = Math.max(...rows.map((o) => o.prob), 0.0001);
  const topProb = Math.max(...rows.map((o) => o.prob));
  return (
    <div>
      <div className={s.head}>
        <span className={s.headline}>{odds.headline}</span>
        <span className="badge-modeled" title="Live public quotes, read-only">
          Live · <SourceBadge source={odds.venue} />
        </span>
      </div>
      <ul className={s.list} aria-label={odds.shape === "ladder" ? "Chance the print lands above each level" : "Priced outcomes"}>
        {rows.map((o) => (
          <li key={o.ticker} className={`${s.row} ${o.prob === topProb && odds.shape === "categorical" ? s.top : ""}`}>
            <span className={s.label}>{o.label}</span>
            <span className={s.prob}>{fmtProb(o.prob)}</span>
            <span className={s.track} aria-hidden>
              <span className={s.fill} style={{ display: "block", width: `${Math.max(1.5, (o.prob / max) * 100)}%` }} />
            </span>
          </li>
        ))}
      </ul>
      <div className={s.foot}>
        <span className="tiny faint">
          {odds.shape === "ladder" ? "Chance the print lands above each level. " : ""}Mid of bid and ask on {odds.venueEventTicker}. Quotes only:
          not purchasable through Brace, and Kalshi bars residents of 55 jurisdictions including India.
        </span>
        <a className="tiny" href={odds.url} target="_blank" rel="noreferrer">
          Market ↗
        </a>
      </div>
    </div>
  );
}

/** A Polymarket or Hyperliquid question, labelled with its source and read time. */
function CrowdOdds({ m }: { m: CrowdMarket }) {
  const rows = m.shape === "categorical" ? [...m.outcomes].sort((a, b) => b.prob - a.prob) : m.outcomes.filter((o) => o.prob >= 0.005);
  const max = Math.max(...rows.map((o) => o.prob), 0.0001);
  const topProb = Math.max(...rows.map((o) => o.prob));
  const at = new Date(m.asOf).toISOString().slice(11, 16);
  return (
    <div>
      <div className={s.head}>
        <span className={s.headline}>{m.headline}</span>
        <span className="badge-modeled" title={`Read from ${SOURCE_LABEL[m.source]} at ${at} UTC`}>
          {m.stale ? "Delayed" : "Live"} · <SourceBadge source={m.source} label={SOURCE_LABEL[m.source]} />
        </span>
      </div>
      <ul className={s.list} aria-label="Priced outcomes">
        {rows.map((o) => (
          <li key={o.ref} className={`${s.row} ${o.prob === topProb ? s.top : ""}`}>
            <span className={s.label}>{o.label}</span>
            <span className={s.prob}>{fmtProb(o.prob)}</span>
            <span className={s.track} aria-hidden>
              <span className={s.fill} style={{ display: "block", width: `${Math.max(1.5, (o.prob / max) * 100)}%` }} />
            </span>
          </li>
        ))}
      </ul>
      <div className={s.foot}>
        <span className="tiny faint">
          The crowd&apos;s odds on {SOURCE_LABEL[m.source]}, read {at} UTC. Quotes only: not purchasable through Brace.
        </span>
        <a className="tiny" href={m.url} target="_blank" rel="noreferrer">
          Market ↗
        </a>
      </div>
    </div>
  );
}

/** Categorical: every outcome. Ladder: up to seven strikes centred on the implied median. */
function visibleOutcomes(o: EventOdds): EventOutcome[] {
  if (o.shape === "categorical") return [...o.outcomes].sort((a, b) => b.prob - a.prob);
  const xs = o.outcomes.filter((x) => x.prob > 0.02 && x.prob < 0.98);
  const pool = xs.length >= 3 ? xs : o.outcomes;
  let i = pool.findIndex((x) => x.prob < 0.5);
  if (i < 0) i = pool.length - 1;
  const start = Math.max(0, Math.min(i - 3, pool.length - 7));
  return pool.slice(start, start + 7);
}

export function LiveOddsSkeleton() {
  return <div className={s.skeleton} aria-busy="true" aria-label="Loading live odds" />;
}
