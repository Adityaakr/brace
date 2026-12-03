/**
 * Stored shapes for the calibration loop: the pre-event snapshot, the public
 * board, the post-event receipt and the running tally. Plain JSON.
 *
 * These extend the shared `Receipt`/`ReceiptLine` in lib/types.ts with what a
 * public, auditable record needs (who, how big, model inputs, data coverage).
 */
import type { Address, EventDef, LiqOdds, MarginMode, ModelInputs, Receipt, ReceiptLine, Side } from "@/lib/types";

import type { CalibrationStats } from "./calibration";
import type { IoStats } from "./io";
import type { MarketOdds } from "./kalshi";
import type { RealizedPath } from "./realized";

export const SNAPSHOT_VERSION = 1;
/** Liq odds at or above this count as "at risk" on the public board. */
export const AT_RISK = 0.25;

/** One position as quoted before the event. */
export interface QuotedLine {
  authority: Address;
  positionId: string;
  symbol: string;
  side: Side;
  size: number;
  notional: number;
  leverage: number;
  marginMode: MarginMode;
  markPrice: number;
  distance: number;
  liquidationPrice: number;
  withEvent: number;
  quiet: number;
  crossMarginLabel: string | null;
}

export interface SymbolRisk {
  symbol: string;
  positions: number;
  oiUsd: number;
  longUsd: number;
  shortUsd: number;
  atRiskUsd: number;
  /** Sum over positions of odds x notional: modeled USD liquidated. */
  expectedLiqUsd: number;
  expectedLiqUsdQuiet: number;
}

export interface BoardAggregate {
  traders: number;
  positions: number;
  oiUsd: number;
  /** Open interest whose liq odds through the release exceed AT_RISK. */
  atRiskUsd: number;
  atRiskPositions: number;
  atRiskTraders: number;
  threshold: number;
  expectedLiqUsd: number;
  expectedLiqUsdQuiet: number;
  expectedLiquidations: number;
  expectedLiquidationsQuiet: number;
  /** Notional by liq-odds band, for the board's distribution bar. */
  bands: Array<{ lo: number; hi: number; oiUsd: number; positions: number }>;
  bySymbol: SymbolRisk[];
  /** Riskiest positions, wallets shortened for the public page. */
  top: Array<Pick<QuotedLine, "symbol" | "side" | "leverage" | "notional" | "distance" | "withEvent" | "quiet" | "marginMode"> & { wallet: string }>;
}

export interface Coverage {
  traderAccounts: number;
  authorities: number;
  fetched: number;
  failed: number;
  withPositions: number;
  slot: number | null;
  source: "phoenix-gti" | "previous-snapshot" | "explicit";
}

export interface EventSnapshot {
  v: typeof SNAPSHOT_VERSION;
  eventId: string;
  event: EventDef;
  takenAt: number;
  /** Minutes between the snapshot and the release. */
  leadMinutes: number;
  window: { start: number; end: number };
  /** Model inputs per symbol, so every quote can be audited. */
  inputs: Record<string, ModelInputs>;
  lines: QuotedLine[];
  board: BoardAggregate;
  market: MarketOdds[];
  coverage: Coverage;
  errors: string[];
  perf: { runtimeMs: number; io: IoStats; quoteMs: number };
}

export interface ReceiptLineX extends ReceiptLine {
  authority: Address;
  notional: number;
  leverage: number;
  marginMode: MarginMode;
  /** Minutes into the window of the first touch, null if untouched. */
  firstTouchMinute: number | null;
  /** False when the price path had gaps (< 90% of minutes) for this symbol. */
  pathComplete: boolean;
}

export interface ReceiptSummary {
  positions: number;
  traders: number;
  touched: number;
  expectedTouches: number;
  expectedTouchesQuiet: number;
  oiUsd: number;
  touchedOiUsd: number;
  expectedLiqUsd: number;
  stats: CalibrationStats;
  /** Same, restricted to quotes of at least 1% (excludes near-certain no's). */
  informative: CalibrationStats;
}

/** The public receipt for one event (all tracked wallets). */
export interface EventReceipt extends Omit<Receipt, "lines"> {
  v: typeof SNAPSHOT_VERSION;
  event: EventDef;
  window: { start: number; end: number };
  leadMinutes: number;
  lines: ReceiptLineX[];
  paths: Record<string, RealizedPath>;
  summary: ReceiptSummary;
  board: BoardAggregate;
  market: MarketOdds[];
  errors: string[];
  perf: { runtimeMs: number; io: IoStats };
}

export interface CalibrationTally {
  v: typeof SNAPSHOT_VERSION;
  updatedAt: number;
  events: Array<{
    eventId: string;
    title: string;
    releaseAt: number;
    positions: number;
    touched: number;
    expectedTouches: number;
    brier: number | null;
  }>;
  overall: CalibrationStats;
  informative: CalibrationStats;
  /** Notional-weighted: modeled vs realized USD whose level was touched. */
  usd: { expected: number; realized: number; total: number };
}

export type { LiqOdds };
