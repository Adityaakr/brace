/**
 * Wire types for the Phoenix public REST API (https://perp-api.phoenix.trade),
 * trimmed to the fields Brace reads. Verified against live responses on
 * 2026-12-03; see docs/PHOENIX.md.
 */

export const PHOENIX_API = "https://perp-api.phoenix.trade";

/** `{ value, decimals, ui }` fixed-point number used in margin payloads. */
export interface FixedNum {
  value: number;
  decimals: number;
  ui: string;
}

export interface RawLeverageTier {
  maxLeverage: number;
  maxSizeBaseLots: number;
}

export interface RawMarket {
  symbol: string;
  marketStatus: string;
  metadata?: {
    name?: string;
    assetClass?: string | null;
    logoUri?: string | null;
    displayColor?: string | null;
    earningsDatesV2?: { date: string; time?: string }[];
  };
  baseLotsDecimals: number;
  /** Quote lots per base lot per tick (absent in the bundled snapshot). */
  tickSize?: number;
  takerFee: number;
  makerFee: number;
  leverageTiers: RawLeverageTier[];
  riskFactors: { maintenanceBps: number };
  isolatedOnly?: boolean;
}

export interface RawPositionRow {
  symbol: string;
  basePositionLots: string;
  entryPriceUsd: string;
  virtualQuotePositionLots?: string;
}

export interface RawPositionMargin {
  positionValue: FixedNum;
  initialMargin: FixedNum;
  maintenanceMargin: FixedNum;
  liquidationPrice: FixedNum;
}

export interface RawMargin {
  effectiveCollateral: FixedNum;
  unrealizedPnl: FixedNum;
  portfolioValue: FixedNum;
  maintenanceMargin: FixedNum;
  initialMargin: FixedNum;
  /** What Phoenix lets the owner withdraw now (against collateral for withdrawals, not equity). */
  withdrawableQuoteCollateral?: FixedNum;
  riskState: string;
  riskTier: string;
  positions: Record<string, RawPositionMargin>;
}

export interface RawSubaccount {
  subaccountIndex: number;
  collateral: string;
  positions?: RawPositionRow[];
  margin?: RawMargin | null;
  marginError?: string | null;
}

export interface RawTraderState {
  authority: string;
  traderPdaIndex: number;
  slot: number;
  snapshot: { subaccounts: RawSubaccount[] };
}

/** GET /v1/view/trader/{traderAccount}: used only to resolve the owner. */
export interface RawTraderView {
  authority: string;
  traderKey: string;
  state: string;
}

export interface RawCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  markOpen?: number;
  markHigh?: number;
  markLow?: number;
  markClose?: number;
}

export function num(f: FixedNum | null | undefined): number {
  if (!f) return 0;
  const n = Number(f.ui);
  return Number.isFinite(n) ? n : f.value / 10 ** f.decimals;
}
