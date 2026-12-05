/**
 * The crowd's liquidation odds: what prediction-market price ladders ("SOL
 * touches $50 by Friday", "BTC touches $40k in December") imply about a
 * position's own liquidation price over its own hold.
 *
 * 1. Take one ladder (one venue, one expiry) and its strikes on the side that
 *    liquidates the position (downside strikes for a long, upside for a short).
 * 2. Fit one implied touch volatility to those strikes with the same barrier
 *    formula the model uses (lib/odds quietTouch: Student-t diffusion, touch
 *    not finish), weighting strikes near the liquidation distance most, in
 *    logit space so 2% and 60% strikes count alike.
 * 3. Evaluate that volatility at the position's liquidation distance over its
 *    hold. Model and crowd now speak the same units.
 *
 * No price is shown when the ladder traded under $10k or no strike sits within
 * 2× of the liquidation distance: "no crowd price for this level" beats a
 * guess. Pure and client-safe: the ticket refits as the trader types.
 */
import { quietTouch } from "@/lib/odds/touch";
import type { CrowdMarket, CrowdSource } from "./types";
import { SOURCE_LABEL } from "./types";

export const CROWD_MIN_VOLUME = 10_000;
/** A strike counts as "close enough" within this factor of the liquidation distance. */
export const CROWD_STRIKE_RANGE = 2;
/** Model and crowd "disagree" when one is more than this multiple of the other. */
export const DISAGREEMENT_RATIO = 2;
/** Below this on both sides, a ratio is noise: no disagreement flag. */
const DISAGREEMENT_FLOOR = 0.005;

/** The part of a crowd ladder the fit needs (compact enough to ship to the browser). */
export interface Ladder {
  source: CrowdSource;
  title: string;
  url: string;
  volumeUsd: number | null;
  closesAt: number;
  asOf: number;
  strikes: { strike: number; direction: "up" | "down"; prob: number }[];
}

export interface CrowdLiq {
  venue: CrowdSource;
  venueLabel: string;
  market: string;
  url: string;
  /** Crowd-implied probability of touching the liquidation price over the hold. */
  probability: number;
  volume: number | null;
  asOf: number;
  /** The fitted touch volatility (annual). */
  impliedVol: number;
  /** When the ladder resolves (epoch ms). */
  closesAt: number;
  /** The strike nearest the liquidation price and the crowd's own price for it. */
  nearest: { strike: number; direction: "up" | "down"; prob: number };
  /** Strikes the fit used. */
  strikesUsed: number;
}

export type CrowdMiss = "no-ladder" | "thin" | "no-strike-near" | "expired";

/** Reduce a crowd market to a ladder, or null when it is not a usable touch ladder. */
export function toLadder(m: CrowdMarket): Ladder | null {
  if (m.shape !== "touch" || m.closesAt === null) return null;
  const strikes = m.outcomes
    .filter((o) => !o.settled && o.strike && o.direction && o.prob > 0 && o.prob < 1)
    .map((o) => ({ strike: o.strike!, direction: o.direction!, prob: o.prob }));
  if (!strikes.length) return null;
  return { source: m.source, title: m.title, url: m.url, volumeUsd: m.volumeUsd, closesAt: m.closesAt, asOf: m.asOf, strikes };
}

const logit = (p: number) => {
  const q = Math.min(1 - 1e-6, Math.max(1e-6, p));
  return Math.log(q / (1 - q));
};

/** Distance (fraction) and side for a strike against spot. */
function strikeGeometry(strike: number, direction: "up" | "down", spot: number): { d: number; side: "long" | "short" } | null {
  if (direction === "down") return strike < spot ? { d: 1 - strike / spot, side: "long" } : null;
  return strike > spot ? { d: strike / spot - 1, side: "short" } : null;
}

/**
 * One implied touch vol for a ladder's strikes on one side, weighted toward
 * `focus` (a liquidation distance). Golden-section search on log vol.
 */
export function fitTouchVol(
  ladder: Ladder,
  spot: number,
  now: number,
  side: "long" | "short",
  focus: number,
): { vol: number; used: number; rmse: number } | null {
  const minutes = (ladder.closesAt - now) / 60_000;
  if (!(minutes > 1)) return null;
  const pts: { d: number; y: number; w: number }[] = [];
  for (const s of ladder.strikes) {
    const g = strikeGeometry(s.strike, s.direction, spot);
    if (!g || g.side !== side) continue;
    const prox = Math.log(g.d / focus) / Math.LN2; // octaves from the liquidation distance
    pts.push({ d: g.d, y: logit(s.prob), w: Math.exp(-0.5 * prox * prox) + 1e-3 });
  }
  if (!pts.length) return null;
  const loss = (lnVol: number) => {
    const vol = Math.exp(lnVol);
    let acc = 0;
    for (const p of pts) {
      const e = logit(quietTouch(p.d, side, vol, minutes)) - p.y;
      acc += p.w * e * e;
    }
    return acc;
  };
  let a = Math.log(0.03);
  let b = Math.log(8);
  const gr = (Math.sqrt(5) - 1) / 2;
  let c = b - gr * (b - a);
  let d = a + gr * (b - a);
  let fc = loss(c);
  let fd = loss(d);
  for (let i = 0; i < 60 && b - a > 1e-4; i++) {
    if (fc < fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - gr * (b - a);
      fc = loss(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + gr * (b - a);
      fd = loss(d);
    }
  }
  const lnVol = (a + b) / 2;
  const wsum = pts.reduce((s, p) => s + p.w, 0);
  return { vol: Math.exp(lnVol), used: pts.length, rmse: Math.sqrt(loss(lnVol) / wsum) };
}

export interface CrowdQuery {
  side: "long" | "short";
  /** Fractional adverse move to liquidation. */
  distance: number;
  spot: number;
  /** End of the hold (epoch ms). */
  until: number;
  now: number;
  minVolume?: number;
}

/**
 * The crowd's odds that this position's liquidation price trades within its
 * hold, from the best ladder (expiry nearest the hold's end among those that
 * qualify), or why there is none.
 */
export function crowdLiqOdds(ladders: readonly Ladder[], q: CrowdQuery): { ok: true; crowd: CrowdLiq } | { ok: false; reason: CrowdMiss } {
  if (!ladders.length) return { ok: false, reason: "no-ladder" };
  const minVolume = q.minVolume ?? CROWD_MIN_VOLUME;
  let reason: CrowdMiss = "no-ladder";
  let best: { crowd: CrowdLiq; gap: number } | null = null;
  const holdMinutes = (q.until - q.now) / 60_000;
  if (!(holdMinutes > 0) || !(q.distance > 0) || !(q.spot > 0)) return { ok: false, reason: "expired" };
  for (const l of ladders) {
    if (l.closesAt <= q.now + 60_000) {
      reason = reason === "no-ladder" ? "expired" : reason;
      continue;
    }
    if ((l.volumeUsd ?? 0) < minVolume) {
      if (reason !== "no-strike-near") reason = "thin";
      continue;
    }
    let nearest: CrowdLiq["nearest"] | null = null;
    let nearestGap = Infinity;
    for (const s of l.strikes) {
      const g = strikeGeometry(s.strike, s.direction, q.spot);
      if (!g || g.side !== q.side) continue;
      const ratio = g.d / q.distance;
      if (ratio < 1 / CROWD_STRIKE_RANGE || ratio > CROWD_STRIKE_RANGE) continue;
      const gap = Math.abs(Math.log(ratio));
      if (gap < nearestGap) {
        nearestGap = gap;
        nearest = s;
      }
    }
    if (!nearest) {
      reason = "no-strike-near";
      continue;
    }
    const fit = fitTouchVol(l, q.spot, q.now, q.side, q.distance);
    if (!fit) continue;
    const probability = quietTouch(q.distance, q.side, fit.vol, holdMinutes);
    const crowd: CrowdLiq = {
      venue: l.source,
      venueLabel: SOURCE_LABEL[l.source],
      market: l.title,
      url: l.url,
      probability,
      volume: l.volumeUsd,
      asOf: l.asOf,
      impliedVol: fit.vol,
      closesAt: l.closesAt,
      nearest,
      strikesUsed: fit.used,
    };
    const gap = Math.abs(Math.log((l.closesAt - q.now) / (q.until - q.now)));
    if (!best || gap < best.gap) best = { crowd, gap };
  }
  return best ? { ok: true, crowd: best.crowd } : { ok: false, reason };
}

/** True when model and crowd differ by more than DISAGREEMENT_RATIO× (and either is material). */
export function disagrees(model: number, crowd: number): boolean {
  if (!(model >= 0) || !(crowd >= 0)) return false;
  if (Math.max(model, crowd) < DISAGREEMENT_FLOOR) return false;
  const lo = Math.max(Math.min(model, crowd), 1e-6);
  return Math.max(model, crowd) / lo > DISAGREEMENT_RATIO;
}

export const CROWD_MISS_LABEL: Record<CrowdMiss, string> = {
  "no-ladder": "No crowd ladder for this market",
  thin: "Crowd ladder under $10k traded",
  "no-strike-near": "No crowd price near this level",
  expired: "Crowd ladder has expired",
};
