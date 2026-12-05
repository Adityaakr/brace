/**
 * Shared domain types for Brace.
 *
 * Every module (lib/phoenix, lib/odds, lib/events, lib/receipts, app/) codes
 * against these. Keep them plain data (JSON-serialisable, no class instances,
 * no Dates) so they cross the server/client and worker boundaries for free.
 *
 * Units, unless a field says otherwise:
 *  - prices and USD amounts are plain numbers in USD
 *  - rates and probabilities are fractions (0.0306 = 3.06%), never percent
 *  - times are epoch milliseconds (UTC)
 *  - annual volatility is a fraction per sqrt(365-day year), e.g. 0.70
 */

/** A base58 Solana public key. Validated by lib/phoenix/address.ts. */
export type Address = string;

export type Side = "long" | "short";

/** Phoenix asset classes, as returned in market metadata. */
export type AssetClass = "crypto" | "equities" | "commodities" | "fx" | "other";

/**
 * How a position is margined.
 *  - "isolated": the position sits alone in an isolated subaccount
 *    (subaccountIndex > 0 on Phoenix); its collateral backs only it.
 *  - "cross": the position shares the cross-margin subaccount (index 0) with
 *    every other position there; liquidation depends on account equity.
 */
export type MarginMode = "isolated" | "cross";

/** One leverage tier of a market. Tiers apply by position size, ascending. */
export interface Tier {
  maxLeverage: number;
  /** Upper bound of the tier, in base units (not lots). */
  maxSizeBase: number;
  /** Initial margin rate for this tier: 1 / maxLeverage. */
  initialMarginRate: number;
}

/** A Phoenix perp market with the risk parameters the odds engine needs. */
export interface Market {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  status: string;
  logoUri?: string;
  displayColor?: string;
  tiers: Tier[];
  /**
   * Maintenance factor: maintenance margin as a fraction of initial margin.
   * 0.5 on every Phoenix market today (riskFactors.maintenanceBps = 5000).
   */
  maintenanceFactor: number;
  takerFee: number;
  makerFee: number;
  isolatedOnly: boolean;
  /** Next scheduled earnings date (ISO date) for equity perps, if any. */
  earningsDates?: { date: string; time?: string }[];
}

/**
 * Live market stats from Phoenix (`GET /v1/markets/stats/latest`). Funding
 * rates are fractions (Phoenix quotes percent; 0.0001 = 0.01%), positive =
 * longs pay shorts. Open interest is in base units; `openInterestUsd` at mark.
 */
export interface MarketStats {
  symbol: string;
  markPrice: number;
  oraclePrice: number | null;
  prevDayMarkPrice: number | null;
  /** (mark − prevDayMark) / prevDayMark. */
  change24h: number | null;
  openInterest: number;
  openInterestUsd: number;
  volume24hUsd: number;
  volume24hBase: number;
  fundingRateHourly: number;
  fundingRate8h: number;
  fundingRateAnnual: number;
  marketCap: number | null;
  /** Epoch ms of Phoenix's snapshot. */
  at: number;
}

/** Brace's liq odds for an isolated position at one leverage through an event. */
export interface LeverageOdds {
  leverage: number;
  long: number;
  short: number;
}

/** One row of the Markets section: a Phoenix market, live stats and its event risk. */
export interface MarketBoardRow {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  logoUri?: string;
  displayColor?: string;
  maxLeverage: number;
  /** Maintenance rate at small size (first tier IM × maintenance factor). */
  maintenanceRate: number;
  takerFee: number;
  makerFee: number;
  isolatedOnly: boolean;
  /** Annual vol the odds model uses for this market. */
  annualVol: number;
  stats: MarketStats | null;
  /** Next scheduled release that moves this market (macro, or its own earnings). */
  nextEvent: { id: string; kind: EventKind; title: string; releaseAt: number } | null;
  /** Liq odds through `nextEvent` for isolated positions; null when no event. */
  eventRisk: {
    eventId: string;
    jumpSd: number;
    odds: LeverageOdds[];
    /** Highest isolated leverage with liq odds ≤ 1% through the event (capped at max). */
    safeLeverage: { long: number; short: number };
  } | null;
}

/** A live price for a market. */
export interface MarkPrice {
  symbol: string;
  price: number;
  /** When the price was read (epoch ms). */
  asOf: number;
}

/**
 * One open perp position, normalised from Phoenix trader state.
 * size is signed in the raw API; here it is split into side + absolute size.
 */
export interface Position {
  /** Stable id: `${authority}:${traderPdaIndex}:${subaccountIndex}:${symbol}`. */
  id: string;
  symbol: string;
  side: Side;
  /** Absolute size in base units (e.g. SOL). */
  size: number;
  entryPrice: number;
  markPrice: number;
  /** |size| * markPrice. */
  notional: number;
  marginMode: MarginMode;
  subaccountIndex: number;
  /**
   * Collateral backing this position, USD. For isolated positions this is the
   * subaccount's effective collateral (cash + unrealized PnL). For cross
   * positions this is the whole cross account's effective collateral (equity).
   */
  collateral: number;
  unrealizedPnl: number;
  /** Maintenance margin rate m = tier IM rate * maintenance factor. */
  maintenanceRate: number;
  /**
   * Maintenance margin of the *other* positions sharing this collateral, USD.
   * 0 for isolated positions; for cross positions, the cross account's total
   * maintenance margin minus this position's own.
   */
  otherMaintenanceMargin: number;
  /** Phoenix's own liquidation price estimate, null when Phoenix reports none. */
  phoenixLiquidationPrice: number | null;
  /** Effective leverage notional / collateral (for cross: notional / account equity). */
  leverage: number;
}

/** Account-level view of one trader PDA, as returned by lib/phoenix. */
export interface Account {
  authority: Address;
  /** Solana slot the snapshot was taken at. */
  slot: number;
  /** When Brace fetched the snapshot (epoch ms). */
  fetchedAt: number;
  positions: Position[];
  /** Cross-margin subaccount summary; null when the wallet has no cross account. */
  cross: {
    equity: number;
    maintenanceMargin: number;
    initialMargin: number;
    riskTier: string;
    /** Phoenix's withdrawable USDC for the cross account; null when Phoenix did not compute margin. */
    withdrawable?: number | null;
  } | null;
  /** Sum of effective collateral across all subaccounts, USD. */
  totalEquity: number;
  /** True when the wallet has no Phoenix trader account at all. */
  empty: boolean;
  /**
   * Set when the pasted address was a Phoenix trader account (PDA) rather
   * than its owner wallet: the address the user pasted. `authority` is the owner.
   */
  resolvedFrom?: Address;
  /** Subaccounts whose margin Brace had to recompute (Phoenix margin unavailable). */
  degraded?: number[];
  /** Served from cache because Phoenix was throttling or down; `fetchedAt` is the real age. */
  stale?: boolean;
}

/** Kinds of scheduled events; each has its own jump-size default. */
export type EventKind =
  | "jobs"
  | "cpi"
  | "fomc"
  | "fomc-presser"
  | "pce"
  | "gdp"
  | "earnings"
  | "other";

/** A scheduled market-moving event on the slate. */
export interface EventDef {
  /** URL slug, e.g. "jobs-2026-12-04". */
  id: string;
  kind: EventKind;
  title: string;
  /** Short label for compact rows, e.g. "Jobs". */
  short: string;
  /** Release time (epoch ms, UTC). */
  releaseAt: number;
  /** IANA zone of the publisher, for display: "America/New_York". */
  sourceZone: string;
  /** Publisher and link for the schedule. */
  source: { name: string; url: string };
  /** Which asset classes the event plausibly moves. */
  moves: AssetClass[];
  /** For earnings: the symbol it applies to. */
  symbol?: string;
  /** One-line note on what is priced / consensus, optional. */
  note?: string;
}

/**
 * The inputs the odds model used, so the UI can show them ("modeled, inputs
 * visible") and receipts can be audited later.
 */
export interface ModelInputs {
  /** Annual volatility used for diffusion. */
  annualVol: number;
  /** Std-dev of the one-off log jump at release time (0 for quiet). */
  jumpSd: number;
  /** Window length in minutes (default 90). */
  windowMinutes: number;
  /** Minutes from window start to the release (default 30). */
  releaseOffsetMinutes: number;
  /** Method used: closed form, or Monte Carlo with N paths. */
  method: "closed-form" | "monte-carlo";
  paths?: number;
  /** Where the vol figure came from. */
  volSource: "config" | "realized" | "implied";
  /** How a live vol was measured (EWMA of Phoenix 1-minute marks), when volSource is "realized". */
  vol?: VolEstimateInfo;
  /** Student-t degrees of freedom of the diffusion (0 = Gaussian). */
  tailDf?: number;
  /** Where the release jump came from (config/models jumpFor). */
  jumpSource?: "fitted" | "floor" | "scaled" | "prior";
  /** Odds model version (config/models MODEL_VERSION). */
  modelVersion?: string;
}

/** Provenance of a live volatility estimate. */
export interface VolEstimateInfo {
  method: "ewma";
  /** EWMA half-life, days. */
  halfLifeDays: number;
  /** Lookback, days. */
  lookbackDays: number;
  /** Returns used. */
  samples: number;
  /** Bar size(s) the returns came from, e.g. "1m" or "1m+15m". */
  bars: string;
  /** Last mark used (epoch ms). */
  asOf: number;
}

/** Modeled liquidation odds for one position through one event window. */
export interface LiqOdds {
  positionId: string;
  eventId: string;
  /**
   * Fractional price move to liquidation from the current mark, always
   * positive: 0.0306 means a 3.06% adverse move liquidates.
   */
  distance: number;
  /** Price at which the position liquidates under Brace's model. */
  liquidationPrice: number;
  /** Probability the price touches the liquidation level in the window with the release. */
  withEvent: number;
  /** Same window on a quiet day (no release jump). */
  quiet: number;
  /** withEvent / quiet, capped for display; Infinity-safe. */
  multiple: number;
  inputs: ModelInputs;
  /**
   * Set for cross-margin positions: explains that the distance moves this one
   * price with all others held still, e.g. "Cross margin: SOL moving alone,
   * other positions held at mark". Null for isolated positions.
   */
  crossMarginLabel: string | null;
}

/** Outcome of one position through one event, recorded after the window. */
export interface ReceiptLine {
  positionId: string;
  symbol: string;
  side: Side;
  quotedWithEvent: number;
  quotedQuiet: number;
  distance: number;
  liquidationPrice: number;
  /** Mark price at quote time. */
  priceAtQuote: number;
  /** Most adverse price reached within the window. */
  worstPrice: number;
  /** Largest adverse move within the window, as a fraction (positive). */
  maxAdverseMove: number;
  touched: boolean;
}

/** A receipt: what Brace quoted before an event versus what happened. */
export interface Receipt {
  id: string;
  eventId: string;
  authority: Address | null;
  /** When the odds were quoted (epoch ms). */
  quotedAt: number;
  /** When the realized path was settled (epoch ms); null until settled. */
  settledAt: number | null;
  lines: ReceiptLine[];
  /** Per-asset realized move over the window, fraction, signed. */
  realizedMoves: Record<string, number>;
}
