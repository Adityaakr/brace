/**
 * Event risk in the terminal: for any position (real or the one the order
 * ticket would open), the modeled odds it liquidates through each upcoming
 * release that moves its market, computed by the same engine as every other
 * Brace number (lib/odds). Closed form, ~0.15 ms per position-event, so the
 * ticket reprices on every keystroke.
 */
import { classifySymbol, volFor } from "@/config/models";
import { isolatedDistance } from "@/lib/odds/distance";
import { computeLiqOdds, holdForDistance, holdThrough, type HoldRelease, type HoldThrough, type OddsOptions } from "@/lib/odds/engine";
import { distanceForTarget, leverageForDistance } from "@/lib/odds/solve";
import { eventMoves } from "@/lib/events/slate";
import type { AssetClass, EventDef, LiqOdds, Position } from "@/lib/types";

/** The vol a terminal prices with (TerminalData.vol): live EWMA or config, labelled. */
export type VolOpts = Pick<OddsOptions, "annualVol" | "volSource" | "vol">;

export interface RiskEvent {
  id: string;
  kind: EventDef["kind"];
  short: string;
  title: string;
  releaseAt: number;
  moves: AssetClass[];
  symbol?: string;
  sourceZone?: string;
}

/** Window still open or ahead: release at most 60 minutes ago. */
const LIVE_AFTER_MS = 60 * 60_000;

function asDef(e: RiskEvent): EventDef {
  return {
    id: e.id,
    kind: e.kind,
    title: e.title,
    short: e.short,
    releaseAt: e.releaseAt,
    sourceZone: e.sourceZone ?? "America/New_York",
    source: { name: "", url: "" },
    moves: e.moves,
    ...(e.symbol ? { symbol: e.symbol } : {}),
  };
}

/** Upcoming releases that move `symbol`, soonest first. */
export function eventsFor(symbol: string, assetClass: AssetClass, events: readonly RiskEvent[], now: number, horizonMs = 30 * 86_400_000): RiskEvent[] {
  return events.filter(
    (e) => e.releaseAt > now - LIVE_AFTER_MS && e.releaseAt <= now + horizonMs && eventMoves(asDef(e), { symbol }, assetClass),
  );
}

export interface EventOdds extends LiqOdds {
  event: RiskEvent;
  /** Odds of touching liquidation from now to the end of this release's window, through every release before it (with `hold`). */
  holdThrough?: number;
}

/**
 * Odds through each upcoming release that moves this position: the release
 * window, and with `hold` the whole hold from now to the end of each window
 * (~1 ms each), which is what badges read.
 */
export function oddsByEvent(
  position: Position,
  assetClass: AssetClass,
  events: readonly RiskEvent[],
  now: number,
  max = 8,
  vol: VolOpts = {},
  hold = false,
): EventOdds[] {
  const out: EventOdds[] = [];
  const ahead = eventsFor(position.symbol, assetClass, events, now);
  for (const e of ahead) {
    const o: EventOdds = { ...computeLiqOdds(position, asDef(e), { assetClass, ...vol }), event: e };
    if (hold) {
      const releases = ahead.filter((r) => r.releaseAt <= e.releaseAt).map(asRelease);
      o.holdThrough = holdThrough(position, asRelease(e), releases, now, { assetClass, ...vol }).touch;
    }
    out.push(o);
    if (out.length === max) break;
  }
  return out;
}

/**
 * Hold-through odds for this position from `now` to the end of `target`'s
 * window, through every release before it that moves its market (lib/odds
 * holdThrough, ~1 ms).
 */
export function holdFor(position: Position, assetClass: AssetClass, events: readonly RiskEvent[], target: RiskEvent, now: number, vol: VolOpts = {}): HoldThrough {
  return holdThrough(position, asRelease(target), holdReleases(position.symbol, assetClass, events, target, now), now, { assetClass, ...vol });
}

const asRelease = (e: RiskEvent | HoldRelease): HoldRelease => ({ id: e.id, releaseAt: e.releaseAt, kind: e.kind, symbol: e.symbol });

/** Odds a trader can ask "Fix my odds" for, through the whole hold. */
export const FIX_TARGETS = [0.01, 0.05, 0.1] as const;

export interface HoldFix {
  /** The largest whole leverage whose odds through the hold stay at or under the target. */
  leverage: number;
  /** Those odds. */
  odds: number;
}

/**
 * "Fix my odds" by leverage: the largest whole leverage, at most `maxLeverage`,
 * whose isolated liquidation level has odds through the same hold (now to the
 * end of `target`'s window, every release on the way) at or under `accept`.
 * Null when not even 1x does. The hold odds use common random numbers, so they
 * are monotone in distance and the bisection is exact (~20 ms).
 */
export function leverageForHold(
  q: { symbol: string; side: Position["side"]; maintenanceRate: number; assetClass: AssetClass; annualVol?: number },
  target: RiskEvent | HoldRelease,
  releases: readonly HoldRelease[],
  now: number,
  accept: number,
  maxLeverage: number,
): HoldFix | null {
  const vol = q.annualVol ?? volFor(q.symbol, q.assetClass ?? classifySymbol(q.symbol));
  const m = q.maintenanceRate;
  const at = (d: number) => holdForDistance(d, q.side, q.symbol, q.assetClass, vol, asRelease(target), releases, now).touch;
  const d = distanceForTarget(accept, at);
  let lev = Math.min(Math.floor(maxLeverage), Math.floor(leverageForDistance(d, q.side, m)));
  while (lev > 1 && at(isolatedDistance(q.side, 1 / lev, m)) > accept) lev--;
  if (lev < 1) return null;
  const odds = at(isolatedDistance(q.side, 1 / lev, m));
  return odds <= accept ? { leverage: lev, odds } : null;
}

/** The releases a hold to the end of `target`'s window passes through, for this market. */
export function holdReleases(symbol: string, assetClass: AssetClass, events: readonly RiskEvent[], target: RiskEvent, now: number): HoldRelease[] {
  return eventsFor(symbol, assetClass, events, now)
    .filter((e) => e.releaseAt <= target.releaseAt)
    .map(asRelease);
}

/** The next release (window odds and hold-through odds) and the worst window odds over the coming week. */
export function riskSummary(position: Position, assetClass: AssetClass, events: readonly RiskEvent[], now: number, vol: VolOpts = {}) {
  const all = oddsByEvent(position, assetClass, events, now, 8, vol);
  const next = all[0] ?? null;
  const week = all.filter((o) => o.event.releaseAt <= now + 7 * 86_400_000);
  const worst = week.reduce<EventOdds | null>((w, o) => (!w || o.withEvent > w.withEvent ? o : w), null);
  const releases = next ? holdReleases(position.symbol, assetClass, events, next.event, now) : [];
  const hold = next ? holdThrough(position, asRelease(next.event), releases, now, { assetClass, ...vol }) : null;
  return { next, worst, all, hold, releases };
}

export type Band = "calm" | "watch" | "danger" | "critical";
export function bandOf(p: number): Band {
  return p >= 0.25 ? "critical" : p >= 0.05 ? "danger" : p >= 0.01 ? "watch" : "calm";
}

/**
 * The liquidation price a note quotes as "near": the price `distance` (a fraction of the mark)
 * against the side, at three significant digits. Null when there is none to quote: no mark, no
 * distance, or a long that liquidates only at zero (float rounding can put that a hair below).
 */
export function roughLiqPrice(mark: number | null | undefined, distance: number | null, side: "long" | "short"): number | null {
  if (distance === null || !mark || !(mark > 0)) return null;
  const at = side === "long" ? mark * (1 - distance) : mark * (1 + distance);
  return Number.isFinite(at) && at > mark * 1e-6 ? Number(at.toPrecision(3)) : null;
}

/** Fraction digits that show a price at about three significant digits (0 from 100 up). */
export function roughDigits(price: number): number {
  return price > 0 && Number.isFinite(price) ? Math.min(20, Math.max(0, 2 - Math.floor(Math.log10(price)))) : 0;
}
