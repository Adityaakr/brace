/**
 * Event risk in the terminal: for any position (real or the one the order
 * ticket would open), the modeled odds it liquidates through each upcoming
 * release that moves its market, computed by the same engine as every other
 * Brace number (lib/odds). Closed form, ~0.15 ms per position-event, so the
 * ticket reprices on every keystroke.
 */
import { computeLiqOdds } from "@/lib/odds/engine";
import { eventMoves } from "@/lib/events/slate";
import type { AssetClass, EventDef, LiqOdds, Position } from "@/lib/types";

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
}

/** Odds through each upcoming release that moves this position. */
export function oddsByEvent(position: Position, assetClass: AssetClass, events: readonly RiskEvent[], now: number, max = 8): EventOdds[] {
  const out: EventOdds[] = [];
  for (const e of eventsFor(position.symbol, assetClass, events, now)) {
    out.push({ ...computeLiqOdds(position, asDef(e), { assetClass }), event: e });
    if (out.length === max) break;
  }
  return out;
}

/** The next release and the worst odds over the coming week. */
export function riskSummary(position: Position, assetClass: AssetClass, events: readonly RiskEvent[], now: number) {
  const all = oddsByEvent(position, assetClass, events, now);
  const next = all[0] ?? null;
  const week = all.filter((o) => o.event.releaseAt <= now + 7 * 86_400_000);
  const worst = week.reduce<EventOdds | null>((w, o) => (!w || o.withEvent > w.withEvent ? o : w), null);
  return { next, worst, all };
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
