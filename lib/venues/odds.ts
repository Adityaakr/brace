/**
 * Liq odds for a position on another Solana venue (Jupiter Perps today),
 * priced by the same engine as Phoenix. The venue reports its own liquidation
 * price, so the distance comes from that rather than from Phoenix's margin
 * tiers; everything after the distance (vol, the release jump, the window,
 * fat tails, hold-through) is lib/odds unchanged.
 */
import { classifySymbol } from "@/config/models";
import { eventMoves } from "@/lib/events";
import { eventTouch, holdForDistance, modelFor, quietTouch } from "@/lib/odds";
import type { EventDef } from "@/lib/types";
import type { VenuePosition } from "./types";

export interface VenueOdds {
  positionId: string;
  eventId: string;
  /** Fractional move from mark to the venue's liquidation price. */
  distance: number;
  /** Touch odds inside the release window. */
  withEvent: number;
  /** The same window with no release. */
  quiet: number;
  /** Holding from `now` to the window's end. */
  hold: number;
  /** False when the release does not move this asset (odds are then quiet-only). */
  moved: boolean;
}

/** Paths for a venue position's hold figure: a few ms each. */
export const VENUE_HOLD_PATHS = 8_000;

/** Distance from mark to the venue's liquidation price, in the direction that liquidates. Null when there is no level. */
export function venueDistance(p: Pick<VenuePosition, "side" | "mark" | "liq">): number | null {
  if (p.liq === null || !(p.mark > 0) || !(p.liq > 0)) return null;
  const d = p.side === "long" ? (p.mark - p.liq) / p.mark : (p.liq - p.mark) / p.mark;
  return Math.max(0, d);
}

/** Price one venue position through `event`. Null when the venue reports no liquidation level. */
export function priceVenuePosition(p: VenuePosition, event: EventDef, now: number, opts: { paths?: number } = {}): VenueOdds | null {
  const distance = venueDistance(p);
  if (distance === null) return null;
  const assetClass = classifySymbol(p.symbol);
  const moved = eventMoves(event, p, assetClass);
  const { annualVol, tailDf, window, model } = modelFor(p, event, { assetClass });
  const quiet = quietTouch(distance, p.side, annualVol, window.minutes, tailDf);
  const withEvent = moved ? eventTouch(distance, p.side, model, window) : quiet;
  // Not moved by this release: holding to the window's end is plain diffusion.
  const windowEnd = event.releaseAt + (window.minutes - window.releaseAt) * 60_000;
  const hold = moved
    ? holdForDistance(distance, p.side, p.symbol, assetClass, annualVol, event, [event], now, { paths: opts.paths ?? VENUE_HOLD_PATHS, tailDf }).touch
    : quietTouch(distance, p.side, annualVol, Math.max(0, (windowEnd - now) / 60_000), tailDf);
  return { positionId: p.id, eventId: event.id, distance, withEvent, quiet, hold, moved };
}

/** The next release (not yet past its window) that moves this position, else the next release at all. */
export function nextEventFor(p: Pick<VenuePosition, "symbol">, events: EventDef[], now: number): EventDef | undefined {
  const ahead = events.filter((e) => e.releaseAt + 60 * 60_000 > now).sort((a, b) => a.releaseAt - b.releaseAt);
  const cls = classifySymbol(p.symbol);
  return ahead.find((e) => eventMoves(e, p, cls)) ?? ahead[0];
}

export interface PricedPosition {
  position: VenuePosition;
  /** The release it is priced through; null when none is ahead. */
  event: Pick<EventDef, "id" | "title" | "short" | "releaseAt"> | null;
  /** Null when the venue reports no liquidation price (nothing honest to price). */
  odds: VenueOdds | null;
}

/** Every position through the next release that moves it, worst first (positions with no level last). */
export function priceBook(positions: VenuePosition[], events: EventDef[], now: number, opts: { paths?: number } = {}): PricedPosition[] {
  return positions
    .map((p) => {
      const e = nextEventFor(p, events, now);
      return { position: p, event: e ? { id: e.id, title: e.title, short: e.short, releaseAt: e.releaseAt } : null, odds: e ? priceVenuePosition(p, e, now, opts) : null };
    })
    .sort((a, b) => (b.odds?.withEvent ?? -1) - (a.odds?.withEvent ?? -1));
}
