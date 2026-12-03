/**
 * The odds engine: position + event -> modeled liq odds, with every input
 * visible. Pure and synchronous (~0.15 ms per position-event), so it runs in a
 * server component or a Web Worker without blocking anything.
 */
import {
  classifySymbol,
  jumpMixture,
  jumpSdFor,
  RELEASE_OFFSET_MINUTES,
  volFor,
  WINDOW_MINUTES,
} from "@/config/models";
import type { AssetClass, EventDef, LiqOdds, ModelInputs, Position } from "@/lib/types";
import { equityAfterMove, liqDistance, liquidationPrice, maintenanceAfterMove, marginStateOf } from "./distance";
import { eventTouch, quietTouch, type PathModel, type Window } from "./touch";

export interface OddsOptions {
  /** Override the annual vol (e.g. a live realized figure). */
  annualVol?: number;
  volSource?: ModelInputs["volSource"];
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
  const jumpSd =
    event === null ? 0 : (opts.jumpSd ?? jumpSdFor(position.symbol, assetClass, event.kind, event.symbol));
  const window: Window = {
    minutes: opts.windowMinutes ?? WINDOW_MINUTES,
    releaseAt: opts.releaseOffsetMinutes ?? RELEASE_OFFSET_MINUTES,
  };
  const model: PathModel = { annualVol, jump: jumpMixture(jumpSd, opts.shock) };
  return { assetClass, annualVol, jumpSd, window, model };
}

export function computeLiqOdds(position: Position, event: EventDef, opts: OddsOptions = {}): LiqOdds {
  const { annualVol, jumpSd, window, model } = modelFor(position, event, opts);
  const distance = liqDistance(marginStateOf(position));
  const withEvent = eventTouch(distance, position.side, model, window);
  const quiet = quietTouch(distance, position.side, annualVol, window.minutes);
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
    },
    crossMarginLabel:
      position.marginMode === "cross"
        ? `Cross margin: ${position.symbol} moving alone, other positions held at mark`
        : null,
  };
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
