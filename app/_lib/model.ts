/**
 * UI view model. Pages render only these shapes; `app/_lib/data.ts` adapts
 * whatever the data layer (lib/) returns into them. Keeping the UI on its own
 * small contract means the screens, OG images and tests never reach into
 * provider payloads, and the adapter is the one place to change when lib/ moves.
 */

export type Side = "long" | "short";
export type MarginMode = "isolated" | "cross";
export type { EventKind } from "@/lib/types";
import type { EventKind } from "@/lib/types";

/** Risk band for a probability, used for colour + label (never colour alone). */
export type Band = "calm" | "watch" | "danger" | "critical";

export interface Position {
  id: string;
  market: string; // "SOL"
  side: Side;
  size: number; // base units, signed positive
  entryPrice: number;
  markPrice: number;
  notional: number; // USD at mark
  collateral: number; // USD backing this position (isolated) or share of equity (cross)
  leverage: number; // notional / collateral
  liqPrice: number;
  /** Fractional distance from mark to liquidation, e.g. 0.0306 */
  liqDistance: number;
  marginMode: MarginMode;
  /** Maintenance margin rate m used in the distance formula. */
  maintenanceRate: number;
  /** Maintenance margin of other positions on the same collateral (cross), USD. */
  otherMaintenanceMargin: number;
  unrealizedPnl: number;
}

export interface Wallet {
  address: string;
  label?: string;
  equity: number;
  collateral: number;
  marginMode: MarginMode | "mixed";
  positions: Position[];
  fetchedAt: string; // ISO
  source: "phoenix";
}

export interface Outcome {
  label: string; // "Beat: > 150k"
  /** Probability of this outcome (market-priced where available). */
  prob: number;
  /** Modeled BTC-equivalent move on this outcome, signed fraction. */
  move: number;
  /** For generic ladders: the move in multiples of each asset's own release jump. */
  sigma?: number;
  /** Where `prob` comes from: a prediction market's board, or Brace's model. */
  source: "kalshi" | "polymarket" | "model";
}

export interface SlateEvent {
  slug: string; // "jobs-2026-12-04"
  kind: EventKind;
  title: string; // "US jobs report"
  short: string; // "Jobs"
  /** Mid-sentence name: "the jobs report", "the Fed decision". */
  phrase: string;
  detail: string; // "November nonfarm payrolls, BLS"
  at: string; // ISO release time
  windowStart: string; // ISO
  windowEnd: string; // ISO
  /** Secondary moment inside the window, e.g. Fed press conference. */
  also?: { label: string; at: string };
  outcomes: Outcome[];
  /** Release jump SD by asset (from config/models), fraction. */
  jumpSd: Record<string, number>;
  sourceUrl?: string;
}

export interface OddsInputs {
  vol: number; // annualised, fraction
  volSource: "config" | "realized" | "implied";
  jumpSd: number; // fraction, 0 for quiet window
  windowMinutes: number;
  releaseOffsetMinutes: number;
  liqDistance: number;
  model: string; // "Lognormal diffusion + Gaussian jump at release, touch probability"
  method: "closed-form" | "monte-carlo";
  paths?: number;
}

export interface PositionOdds {
  market: string;
  side: Side;
  withEvent: number; // P(touch) through the event window
  quiet: number; // same window, no release
  multiple: number;
  inputs: OddsInputs;
  crossLabel?: string; // "Cross margin: account equity, one price moved at a time"
}

export interface ScenarioRow {
  outcome: string;
  prob: number;
  move: number; // signed price move fraction
  pnl: number; // USD
  marginLeft: number; // USD remaining above maintenance
  marginLeftPct: number; // fraction of current margin buffer left
  liquidated: boolean;
}

export type PositionStatus = "exposed" | "clear" | "timeout" | "hedged";

export interface EventExposure {
  event: SlateEvent;
  odds: PositionOdds[]; // one per position it moves
  maxOdds: number;
  status: PositionStatus;
}

export interface ReceiptLine {
  wallet: string; // shortened or label
  /** The full wallet, for a link to its read-only page (/w/). Positions on Phoenix are public. */
  address?: string;
  market: string;
  side: Side;
  leverage: number;
  notional?: number;
  quoted: number; // liq odds quoted before
  quiet: number;
  liqDistance: number;
  /** Worst adverse excursion in the window, signed fraction; null until settled. */
  realizedMove: number | null;
  touched: boolean | null;
  /** Minutes into the window of the first touch. */
  firstTouchMinute?: number | null;
}

export interface RealizedPathView {
  market: string;
  open: number;
  low: number;
  high: number;
  close: number;
  /** [minute, low, high] per 1m bar, for the path chart. */
  bars: [number, number, number][];
  coverage: number;
}

export interface Receipt {
  event: SlateEvent;
  state: "upcoming" | "live" | "settled";
  snapshotAt?: string;
  settledAt?: string;
  realized: RealizedPathView[];
  lines: ReceiptLine[];
  summary: {
    positions: number;
    traders?: number;
    expectedTouches: number;
    expectedTouchesQuiet?: number;
    touched: number | null;
    brier: number | null;
    oiUsd?: number;
    touchedOiUsd?: number;
  };
}

export interface CalibrationBucket {
  lo: number;
  hi: number;
  n: number;
  meanQuoted: number;
  touchedShare: number;
}

export interface Calibration {
  /**
   * "untracked": the event is over but Brace holds no receipt for it (it
   * predates the receipts loop, or no snapshot was taken). Never "upcoming".
   */
  events: { slug: string; title: string; at: string; positions: number; brier: number | null; state: Receipt["state"] | "untracked" }[];
  buckets: CalibrationBucket[];
  totalPositions: number;
}

export interface BoardStats {
  wallets: number;
  positions: number;
  notional: number;
  /** Notional carrying liq odds above 25% into the print. */
  notionalAbove25: number;
  /** Positions grouped into odds bands. */
  bands: { band: Band; positions: number; notional: number }[];
  /** Modeled count of liquidations through the window, and on a quiet day. */
  expectedLiquidations?: number;
  expectedLiquidationsQuiet?: number;
  expectedLiqUsd?: number;
  bySymbol?: { symbol: string; positions: number; oiUsd: number; atRiskUsd: number; expectedLiqUsd: number }[];
  top?: { wallet: string; symbol: string; side: Side; leverage: number; notional: number; distance: number; withEvent: number; quiet: number }[];
  takenAt?: string;
}
