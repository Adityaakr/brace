"use client";

import { useMemo, useState } from "react";
import { MODEL_VERSION } from "@/config/models";
import { CROWD_MISS_LABEL, crowdLiqOdds, disagrees, type Ladder } from "@/lib/crowd/implied";
import { holdForDistance, type HoldRelease, type HoldThrough } from "@/lib/odds/engine";
import { distanceForTarget, leverageForDistance } from "@/lib/odds/solve";
import { isolatedDistance } from "@/lib/odds/distance";
import { relTime } from "@/lib/terminal/format";
import { bandOf, type EventOdds, type VolOpts } from "@/lib/terminal/risk";
import type { AssetClass, Position, Side } from "@/lib/types";
import { BAND_LABEL, fmtLev, fmtProb, fmtUsdCompact } from "../../_lib/format";
import o from "./order.module.css";

/** Odds a trader can ask "Fix my odds" for, through the whole hold. */
const TARGETS = [0.01, 0.05, 0.1] as const;

const ET = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" });

export interface RiskCardProps {
  position: Position;
  assetClass: AssetClass;
  side: Side;
  leverage: number;
  maxLeverage: number;
  /** "cross" adds a note: odds treat the position as isolated (this price moving alone). */
  mode: "cross" | "isolated";
  next: EventOdds;
  /** Hold-through odds to the end of `next`'s window (riskSummary().hold). */
  hold: HoldThrough;
  /** The releases that hold passes through (riskSummary().releases). */
  releases: readonly HoldRelease[];
  /** Worst release-window odds this week, when it is not `next`. */
  worst: EventOdds | null;
  ladders: readonly Ladder[];
  mark: number;
  vol: VolOpts & { annualVol: number };
  now: number;
  /** Set the ticket's leverage ("Fix my odds" on a new order). */
  onLeverage: (lev: number) => void;
}

/**
 * The ticket's risk card: Brace's odds that this order's position is
 * liquidated, three ways, with one button to fix them.
 *  1. Through the hold: from now to the end of the next release's window,
 *     through every release on the way (the headline and the badge).
 *  2. The release adds: the 90-minute window against a quiet one.
 *  3. The crowd: what prediction-market price ladders imply for the same
 *     price over the same hold, linked to the market, flagged when model and
 *     crowd differ by more than 2x.
 * "Fix my odds" sizes by risk: pick the odds you accept through the hold and
 * the ticket takes the largest leverage that fits.
 */
export function RiskCard(p: RiskCardProps) {
  const { position, side, next, hold, releases, worst, ladders, mark, vol, now } = p;
  const band = bandOf(hold.touch);
  const [fixOpen, setFixOpen] = useState(false);
  const [target, setTarget] = useState<(typeof TARGETS)[number]>(0.05);

  const crowd = useMemo(
    () => (mark > 0 ? crowdLiqOdds(ladders, { side, distance: next.distance, spot: mark, until: hold.to, now }) : null),
    [ladders, side, next.distance, mark, hold.to, now],
  );
  const flag = crowd?.ok ? disagrees(hold.touch, crowd.crowd.probability) : false;

  // Size by risk: the largest whole leverage whose odds through the same hold stay under the target.
  // Common random numbers make the hold odds exactly monotone in distance, so bisection is safe.
  const fix = useMemo(() => {
    if (!fixOpen) return null;
    const m = position.maintenanceRate;
    const tgt = { id: next.event.id, releaseAt: next.event.releaseAt, kind: next.event.kind, symbol: next.event.symbol };
    const at = (d: number) => holdForDistance(d, side, position.symbol, p.assetClass, vol.annualVol, tgt, releases, now).touch;
    const d = distanceForTarget(target, at);
    let lev = Math.min(p.maxLeverage, Math.floor(leverageForDistance(d, side, m)));
    while (lev > 1 && at(isolatedDistance(side, 1 / lev, m)) > target) lev--;
    if (lev < 1) return null;
    const odds = at(isolatedDistance(side, 1 / lev, m));
    return odds <= target ? { lev, odds } : null;
  }, [fixOpen, target, position.maintenanceRate, position.symbol, next.event, releases, now, vol.annualVol, side, p.assetClass, p.maxLeverage]);

  const volLabel = vol.volSource === "realized" ? `${Math.round(vol.annualVol * 100)}% live vol (Phoenix 1-min EWMA)` : `${Math.round(vol.annualVol * 100)}% vol (config)`;

  return (
    <section className={o.risk} data-band={band} aria-label="Liquidation odds of this order">
      <div className={o.riskHead}>
        <span className={o.riskEyebrow}>
          Liq odds through {next.event.short} · {relTime(next.event.releaseAt, now)}
        </span>
        <span className={o.chip} data-band={band}>
          {BAND_LABEL[band]}
        </span>
      </div>

      <div className={o.riskMain}>
        <b>{fmtProb(hold.touch)}</b>
        <span>
          Through the hold: now to {ET.format(hold.to)} ET{hold.releases.length > 1 ? `, ${hold.releases.length} releases` : ""}
        </span>
      </div>

      <dl className={o.riskRows}>
        <div>
          <dt>The release adds</dt>
          <dd>
            {next.withEvent > next.quiet ? `+${fmtProb(next.withEvent - next.quiet)}` : "Nothing"}{" "}
            <span>
              {fmtProb(next.withEvent)} in its 90-min window vs {fmtProb(next.quiet)} quiet
            </span>
          </dd>
        </div>
        <div>
          <dt>The crowd</dt>
          <dd>
            {crowd?.ok ? (
              <>
                {fmtProb(crowd.crowd.probability)}{" "}
                <a href={crowd.crowd.url} target="_blank" rel="noreferrer" title={`Implied touch vol ${Math.round(crowd.crowd.impliedVol * 100)}%, fitted to ${crowd.crowd.strikesUsed} strikes`}>
                  <span>
                    {crowd.crowd.venueLabel} · {crowd.crowd.market}
                    {crowd.crowd.volume ? ` · ${fmtUsdCompact(crowd.crowd.volume)} traded` : ""}
                  </span>
                </a>
              </>
            ) : (
              <span>{crowd ? (crowd.reason === "no-strike-near" ? "No crowd price for this level" : CROWD_MISS_LABEL[crowd.reason]) : "No live mark"}</span>
            )}
          </dd>
        </div>
      </dl>

      {flag && crowd?.ok ? (
        <p className={o.riskFlag} role="note">
          Model and crowd disagree: {fmtProb(hold.touch)} vs {fmtProb(crowd.crowd.probability)} ({ratio(hold.touch, crowd.crowd.probability)}). Brace shows both; neither is advice.
        </p>
      ) : null}

      <p className={o.riskSub}>
        Liquidates on a {(next.distance * 100).toFixed(2)}% move against you
        {worst && worst.event.id !== next.event.id ? ` · ${fmtProb(worst.withEvent)} in the ${worst.event.short} window this week` : ""}
      </p>

      <button type="button" className={o.fixBtn} aria-expanded={fixOpen} onClick={() => setFixOpen((v) => !v)}>
        Fix my odds
      </button>
      {fixOpen ? (
        <div className={o.fix}>
          <div className={o.fixTargets} role="radiogroup" aria-label="Odds you accept through the hold">
            <span>Accept at most</span>
            {TARGETS.map((t) => (
              <button key={t} type="button" role="radio" aria-checked={target === t} onClick={() => setTarget(t)}>
                {t * 100}%
              </button>
            ))}
          </div>
          {fix ? (
            fix.lev >= p.leverage ? (
              <p className={o.riskSub}>
                {fmtLev(p.leverage)} already sits under {target * 100}% through the hold ({fmtProb(hold.touch)}).
              </p>
            ) : (
              <div className={o.fixRow}>
                <span>
                  Cut to <b>{fmtLev(fix.lev)}</b>: {fmtProb(fix.odds)} through the hold
                </span>
                <button type="button" className={o.safer} onClick={() => p.onLeverage(fix.lev)}>
                  Use {fmtLev(fix.lev)}
                </button>
              </div>
            )
          ) : (
            <p className={o.riskSub}>No leverage keeps the odds under {target * 100}% through this hold. Wait for the window to pass, or skip this one.</p>
          )}
          <p className={o.fine}>Hedge on World: next, once the World ticket ships.</p>
        </div>
      ) : null}

      <p className={o.fine}>
        {p.mode === "cross" ? "Odds treat this position as isolated: its own price moving, the rest of your book held at mark. " : ""}
        {volLabel} · model {MODEL_VERSION} · <a href="/calibration">how it scores</a>
      </p>
    </section>
  );
}

function ratio(a: number, b: number): string {
  const hi = Math.max(a, b);
  const lo = Math.max(Math.min(a, b), 1e-6);
  const x = hi / lo;
  return x >= 10 ? `${Math.round(x)}×` : `${x.toFixed(1)}×`;
}
