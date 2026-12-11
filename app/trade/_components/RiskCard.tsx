"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { MODEL_VERSION } from "@/config/models";
import { CROWD_MISS_LABEL, crowdLiqOdds, disagrees, type Ladder } from "@/lib/crowd/implied";
import type { HoldRelease, HoldThrough } from "@/lib/odds/engine";
import { relTime } from "@/lib/terminal/format";
import { bandOf, FIX_TARGETS as TARGETS, leverageForHold, type EventOdds, type VolOpts } from "@/lib/terminal/risk";
import type { AssetClass, Position, Side } from "@/lib/types";
import { BAND_LABEL, fmtLev, fmtProb, fmtUsdCompact } from "../../_lib/format";
import o from "./order.module.css";

// Option (c), World cover: loaded only when Fix my odds opens.
const WorldFix = dynamic(() => import("../../_components/world/WorldFix").then((m) => m.WorldFix), {
  ssr: false,
  loading: () => <p className={o.fine}>Asking World…</p>,
});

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
  const fix = useMemo(() => {
    if (!fixOpen) return null;
    const r = leverageForHold(
      { symbol: position.symbol, side, maintenanceRate: position.maintenanceRate, assetClass: p.assetClass, annualVol: vol.annualVol },
      next.event,
      releases,
      now,
      target,
      p.maxLeverage,
    );
    return r ? { lev: r.leverage, odds: r.odds } : null;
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

      <div className={o.riskHero}>
        <Gauge p={hold.touch} band={band} />
        <div className={o.riskMain}>
          <b>{fmtProb(hold.touch)}</b>
          <span>
            Through the hold: now to {ET.format(hold.to)} ET{hold.releases.length > 1 ? `, ${hold.releases.length} releases` : ""}
          </span>
        </div>
      </div>

      <Runway distance={next.distance} sigma={vol.annualVol * Math.sqrt(Math.max(0, hold.to - now) / YEAR_MS)} side={side} />

      <dl className={o.riskTiles}>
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
          <WorldFix
            eventId={next.event.id}
            symbol={position.symbol}
            side={position.side}
            marginUsd={Math.min(position.collateral, position.notional / Math.max(1, p.leverage))}
            className={o.fine}
          />
        </div>
      ) : null}

      <p className={o.fine}>
        {p.mode === "cross" ? "Odds treat this position as isolated: its own price moving, the rest of your book held at mark. " : ""}
        {volLabel} · model {MODEL_VERSION} · <a href="/calibration">how it scores</a>
      </p>
    </section>
  );
}

const YEAR_MS = 365.25 * 24 * 3600_000;
const BAND_COLOR: Record<string, string> = { calm: "var(--calm)", watch: "var(--watch)", danger: "var(--danger)", critical: "var(--danger)" };

/** The odds as a ring: how much of the circle the hold's liquidation odds fill. */
function Gauge({ p, band }: { p: number; band: string }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  const f = Math.min(1, Math.max(0, p));
  return (
    <svg className={o.gauge} viewBox="0 0 56 56" width="56" height="56" aria-hidden="true">
      <circle cx="28" cy="28" r={r} fill="none" style={{ stroke: "rgb(var(--ink-rgb) / 0.08)" }} strokeWidth="6" />
      <circle
        cx="28"
        cy="28"
        r={r}
        fill="none"
        stroke={BAND_COLOR[band] ?? "var(--calm)"}
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray={`${Math.max(f * c, f > 0 ? 2 : 0)} ${c}`}
        transform="rotate(-90 28 28)"
      />
    </svg>
  );
}

/**
 * The runway: how far the price can move against the position before it is
 * liquidated, against the typical move over the same hold (1σ from the vol
 * the odds use; the release's own jump comes on top). A liquidation inside
 * the shaded band is one ordinary move away.
 */
function Runway({ distance, sigma, side }: { distance: number; sigma: number; side: Side }) {
  if (!(distance > 0) || !(sigma > 0)) return null;
  // The scale reaches past whichever is further, so both marks always show.
  const span = Math.max(distance, sigma * 2) * 1.15;
  const liqAt = Math.min(1, distance / span);
  const band = Math.min(1, sigma / span);
  const ratioTxt = distance / sigma;
  const pct = (x: number) => `${(x * 100).toFixed(x < 0.01 ? 2 : 1)}%`;
  return (
    <div className={o.runway} aria-label={`Liquidation ${pct(distance)} away; a typical move through the hold is ${pct(sigma)}`} role="img">
      <div className={o.runwayTrack}>
        <span className={o.runwayBand} style={{ width: `${band * 100}%` }} />
        <span className={o.runwayLiq} style={{ left: `${liqAt * 100}%` }} />
      </div>
      <div className={o.runwayLegend}>
        <span>
          Liq <b>{pct(distance)}</b> {side === "long" ? "below" : "above"} the mark
        </span>
        <span>
          {ratioTxt < 1 ? "inside" : `${ratioTxt.toFixed(1)}×`} a typical move through the hold ({pct(sigma)}, 1σ)
        </span>
      </div>
    </div>
  );
}

function ratio(a: number, b: number): string {
  const hi = Math.max(a, b);
  const lo = Math.max(Math.min(a, b), 1e-6);
  const x = hi / lo;
  return x >= 10 ? `${Math.round(x)}×` : `${x.toFixed(1)}×`;
}
