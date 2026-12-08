/**
 * The odds engine: position + event -> modeled liq odds, with every input
 * visible. Pure and synchronous (~0.15 ms per position-event), so it runs in a
 * server component or a Web Worker without blocking anything.
 */
import {
  classifySymbol,
  jumpFor,
  jumpMixture,
  MODEL_VERSION,
  RELEASE_OFFSET_MINUTES,
  volFor,
  WINDOW_MINUTES,
} from "@/config/models";
import type { AssetClass, EventDef, LiqOdds, ModelInputs, Position, VolEstimateInfo } from "@/lib/types";
import { equityAfterMove, liqDistance, liquidationPrice, maintenanceAfterMove, marginStateOf } from "./distance";
import { holdThroughTouch, type HoldLeg, type HoldResult } from "./hold";
import { eventTouch, quietTouch, tailOf, type PathModel, type Window } from "./touch";

export interface OddsOptions {
  /** Override the annual vol (e.g. a live realized figure). */
  annualVol?: number;
  volSource?: ModelInputs["volSource"];
  /** How the live vol was measured, echoed into the inputs. */
  vol?: VolEstimateInfo;
  /** Student-t degrees of freedom (default TAIL_DF); 0 = Gaussian. */
  tailDf?: number;
  /** Override the jump SD. */
  jumpSd?: number;
  /** Use the fat-tail shock mixture for the release jump. */
  shock?: boolean;
  windowMinutes?: number;
  releaseOffsetMinutes?: number;
  /** Asset class of the position's market, if known (FX comes back unlabelled). */
  assetClass?: AssetClass;
}

/** Cap for the event/quiet multiple, so "∞×" never reaches the UI. */
export const MAX_MULTIPLE = 9999;

export function modelFor(position: Pick<Position, "symbol">, event: EventDef | null, opts: OddsOptions = {}) {
  const assetClass = opts.assetClass ?? classifySymbol(position.symbol);
  const annualVol = opts.annualVol ?? volFor(position.symbol, assetClass);
  const fit = event === null ? null : jumpFor(position.symbol, assetClass, event.kind, event.symbol);
  const jumpSd = event === null ? 0 : (opts.jumpSd ?? fit!.sd);
  const jumpSource: ModelInputs["jumpSource"] = opts.jumpSd !== undefined || !fit ? undefined : fit.source;
  const window: Window = {
    minutes: opts.windowMinutes ?? WINDOW_MINUTES,
    releaseAt: opts.releaseOffsetMinutes ?? RELEASE_OFFSET_MINUTES,
  };
  const tailDf = tailOf(opts.tailDf);
  const model: PathModel = { annualVol, jump: jumpMixture(jumpSd, opts.shock), tailDf };
  return { assetClass, annualVol, jumpSd, jumpSource, tailDf, window, model };
}

export function computeLiqOdds(position: Position, event: EventDef, opts: OddsOptions = {}): LiqOdds {
  const { annualVol, jumpSd, jumpSource, tailDf, window, model } = modelFor(position, event, opts);
  const distance = liqDistance(marginStateOf(position));
  const withEvent = eventTouch(distance, position.side, model, window);
  const quiet = quietTouch(distance, position.side, annualVol, window.minutes, tailDf);
  const multiple = quiet > 0 ? Math.min(MAX_MULTIPLE, withEvent / quiet) : withEvent > 0 ? MAX_MULTIPLE : 1;
  return {
    positionId: position.id,
    eventId: event.id,
    distance,
    liquidationPrice: liquidationPrice(position.markPrice, position.side, distance),
    withEvent,
    quiet,
    multiple,
    inputs: {
      annualVol,
      jumpSd,
      windowMinutes: window.minutes,
      releaseOffsetMinutes: window.releaseAt,
      method: "closed-form",
      volSource: opts.volSource ?? "config",
      ...(opts.vol ? { vol: opts.vol } : {}),
      tailDf,
      ...(jumpSource ? { jumpSource } : {}),
      modelVersion: MODEL_VERSION,
    },
    crossMarginLabel:
      position.marginMode === "cross"
        ? `Cross margin: ${position.symbol} moving alone, other positions held at mark`
        : null,
  };
}

/** A release the hold passes through: when, and what it does to this asset. */
export interface HoldRelease {
  id: string;
  releaseAt: number;
  kind: EventDef["kind"];
  symbol?: string;
}

export interface HoldThrough extends HoldResult {
  /** Hold start and end (end of the target event's window), epoch ms. */
  from: number;
  to: number;
  /** Releases inside the hold whose jump the paths take, in order. */
  releases: string[];
}

/**
 * The legs of a hold from `now` to the end of `target`'s window, with a jump
 * at every release in `releases` (the target included) that falls inside it.
 * `releases` must already be filtered to events that move this asset.
 */
export function holdLegs(
  symbol: string,
  assetClass: AssetClass,
  target: HoldRelease,
  releases: readonly HoldRelease[],
  now: number,
  opts: Pick<OddsOptions, "shock" | "windowMinutes" | "releaseOffsetMinutes"> = {},
): { legs: HoldLeg[]; from: number; to: number; releases: string[] } {
  const after = ((opts.windowMinutes ?? WINDOW_MINUTES) - (opts.releaseOffsetMinutes ?? RELEASE_OFFSET_MINUTES)) * 60_000;
  const to = target.releaseAt + after;
  const legs: HoldLeg[] = [];
  const used: string[] = [];
  if (to <= now) return { legs, from: now, to, releases: used };
  const stops = [...releases.filter((r) => r.releaseAt > now && r.releaseAt <= target.releaseAt && r.id !== target.id), ...(target.releaseAt > now ? [target] : [])].sort(
    (a, b) => a.releaseAt - b.releaseAt,
  );
  let t = now;
  for (const r of stops) {
    const sd = jumpFor(symbol, assetClass, r.kind, r.symbol).sd;
    legs.push({ minutes: (r.releaseAt - t) / 60_000, jump: jumpMixture(sd, opts.shock) });
    used.push(r.id);
    t = r.releaseAt;
  }
  legs.push({ minutes: (to - t) / 60_000 });
  return { legs, from: now, to, releases: used };
}

/**
 * Hold-through odds for a position: P(touch liquidation) from `now` to the
 * end of `target`'s window, through every release in `releases` on the way.
 * Seeded Monte Carlo (lib/odds/hold), ~1 ms for 20k paths over a few legs.
 */
export function holdThrough(
  position: Position,
  target: HoldRelease,
  releases: readonly HoldRelease[],
  now: number,
  opts: OddsOptions & { paths?: number; seed?: number } = {},
): HoldThrough {
  const assetClass = opts.assetClass ?? classifySymbol(position.symbol);
  const annualVol = opts.annualVol ?? volFor(position.symbol, assetClass);
  const distance = liqDistance(marginStateOf(position));
  return holdForDistance(distance, position.side, position.symbol, assetClass, annualVol, target, releases, now, opts);
}

/** holdThrough for a bare liquidation distance (the API and the leverage solver). */
export function holdForDistance(
  distance: number,
  side: Position["side"],
  symbol: string,
  assetClass: AssetClass,
  annualVol: number,
  target: HoldRelease,
  releases: readonly HoldRelease[],
  now: number,
  opts: Pick<OddsOptions, "shock" | "windowMinutes" | "releaseOffsetMinutes" | "tailDf"> & { paths?: number; seed?: number } = {},
): HoldThrough {
  const h = holdLegs(symbol, assetClass, target, releases, now, opts);
  const r = holdThroughTouch(distance, side, annualVol, h.legs, { paths: opts.paths, seed: opts.seed, tailDf: opts.tailDf });
  return { ...r, from: h.from, to: h.to, releases: h.releases };
}

export interface ScenarioRow {
  /** Signed price move, fraction (−0.03 = price down 3%). */
  move: number;
  price: number;
  pnl: number;
  equity: number;
  maintenanceMargin: number;
  /** Equity above maintenance, USD (negative = liquidated). */
  marginLeft: number;
  liquidated: boolean;
}

/** Default moves for the scenario table: the print's ±1, ±2, ±3 jump SDs plus the liq level. */
export function scenarioMoves(jumpSd: number): number[] {
  const s = jumpSd > 0 ? jumpSd : 0.01;
  return [-3 * s, -2 * s, -s, s, 2 * s, 3 * s];
}

/** What each price move does to this position's PnL and remaining margin. */
export function scenarioTable(position: Position, moves: number[]): ScenarioRow[] {
  const s = marginStateOf(position);
  return moves.map((move) => {
    const equity = equityAfterMove(s, move);
    const maintenanceMargin = maintenanceAfterMove(s, move);
    return {
      move,
      price: position.markPrice * (1 + move),
      pnl: equity - s.equity,
      equity,
      maintenanceMargin,
      marginLeft: equity - maintenanceMargin,
      liquidated: equity <= maintenanceMargin,
    };
  });
}

/** Highest-odds position for an event (for the slate row). */
export function worstOdds(odds: LiqOdds[]): LiqOdds | null {
  let worst: LiqOdds | null = null;
  for (const o of odds) if (!worst || o.withEvent > worst.withEvent) worst = o;
  return worst;
}

/** Liq odds over a short window with no release in it (a World Up/Down round). */
export interface WindowOdds {
  /** Chance the mark touches the liquidation price within the window, 0–1. Modeled. */
  odds: number;
  minutes: number;
  distance: number;
  liquidationPrice: number;
  inputs: { annualVol: number; tailDf: number; windowMinutes: number; method: "closed-form"; modelVersion: string };
}

/**
 * The chance a position is liquidated within the next `minutes` on a quiet
 * tape: the same barrier model as the release odds, with no release jump.
 * The market view's Brace AI summary uses it for a World round's window.
 */
export function windowOdds(position: Position, minutes: number, opts: Pick<OddsOptions, "annualVol" | "tailDf" | "assetClass"> = {}): WindowOdds {
  const assetClass = opts.assetClass ?? classifySymbol(position.symbol);
  const annualVol = opts.annualVol ?? volFor(position.symbol, assetClass);
  const tailDf = tailOf(opts.tailDf);
  const distance = liqDistance(marginStateOf(position));
  const m = Math.max(0, minutes);
  return {
    odds: m > 0 ? quietTouch(distance, position.side, annualVol, m, tailDf) : 0,
    minutes: m,
    distance,
    liquidationPrice: liquidationPrice(position.markPrice, position.side, distance),
    inputs: { annualVol, tailDf, windowMinutes: m, method: "closed-form", modelVersion: MODEL_VERSION },
  };
}
