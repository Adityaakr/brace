/**
 * Trading and Neutralize-play types.
 *
 * Same conventions as lib/types.ts: plain JSON data, prices and USD amounts
 * as numbers, rates as fractions, times as epoch ms. Anything that crosses the
 * wire to the browser (build results, simulations, tickets) lives here so the
 * server builder, API routes and ticket UI share one contract.
 */
import type { Address, Side } from "@/lib/types";

/** The three Neutralize plays, plus Shield (the zero-fee isolated-margin move). */
export type PlayKind = "timeout" | "shield" | "hedge" | "floor";

/** When a leg fires. */
export type Trigger =
  /** Fire at a wall-clock time (epoch ms). The default for prints. */
  | { kind: "clock"; at: number }
  /** Fire once the event resolves to `outcome` (e.g. "25 bp hike"). */
  | { kind: "outcome"; eventId: string; outcome: string; at: number }
  /** Fire when a market-implied probability crosses a line. */
  | {
      kind: "odds";
      marketId: string;
      label: string;
      /** Fire when probability is `above` (>=) or `below` (<=) the line. */
      direction: "above" | "below";
      line: number;
    }
  /** Fire immediately when the user taps. */
  | { kind: "now" };

/** One orderbook level: [price, size in base units]. Phoenix wire shape. */
export type BookLevel = [price: number, size: number];

export interface Orderbook {
  symbol: string;
  bids: BookLevel[];
  asks: BookLevel[];
  mid: number | null;
  /** Epoch ms the book was read. */
  asOf: number;
}

/** Result of walking the book for a market order. */
export interface FillEstimate {
  /** Size that can fill inside the price limit, base units. */
  filled: number;
  /** Requested size, base units. */
  requested: number;
  /** Volume-weighted average fill price, NaN when nothing fills. */
  avgPrice: number;
  /** Worst level touched. */
  worstPrice: number;
  /** Price limit sent with the IOC order (the slippage cap). */
  limitPrice: number;
  /** (avgPrice vs mid) adverse fraction, >= 0. */
  impact: number;
  /** True when the whole size fills inside the cap. */
  complete: boolean;
}

/** Liquidation geometry for one position at a given collateral/notional. */
export interface LiqGeometry {
  /** Fractional adverse move to liquidation, > 0; 0 when already liquidatable. */
  distance: number;
  liquidationPrice: number;
  /** notional / collateral. */
  leverage: number;
}

export interface OddsPair {
  withEvent: number;
  quiet: number;
}

/** Cost breakdown in USD; every line is >= 0. */
export interface CostBreakdown {
  /** Phoenix taker fees across every leg. */
  exchangeFees: number;
  /** Flight builder fee across every leg (0 until a builder code is set). */
  builderFees: number;
  /** Expected price impact from the live book across every leg. */
  impact: number;
  /** Solana network + priority fees, USD. */
  network: number;
  /** Premium paid for hedge/floor contracts (incl. venue fees). */
  premium: number;
  total: number;
}

/** One executable step of a play. */
export interface PlayLeg {
  id: string;
  kind: "cut" | "restore" | "shield" | "unshield" | "buy-cover";
  label: string;
  trigger: Trigger;
  /** For order legs: base units and direction of the order. */
  order?: { side: "buy" | "sell"; size: number; reduceOnly: boolean };
  /** For collateral legs: USD moved. */
  amount?: number;
}

/** A priced Neutralize ticket: what the trader sees before tapping. */
export interface Ticket {
  play: PlayKind;
  positionId: string;
  eventId: string;
  /** Can Brace build and send this play's transactions today? */
  executable: boolean;
  /** Why not, when executable is false (quote-only, geo-blocked, ...). */
  blockedReason: string | null;
  headline: string;
  cost: CostBreakdown;
  /** Plain-language "what you keep if you are right". */
  keep: string;
  /** Worst-case loss through the window with the play, USD. */
  worstCase: number;
  /** Worst case without the play (usually the collateral at risk). */
  worstCaseWithout: number;
  before: LiqGeometry & OddsPair;
  after: LiqGeometry & OddsPair;
  legs: PlayLeg[];
  /** Short honest caveats rendered under the ticket. */
  caveats: string[];
}

/** Order types the terminal can send. Stops are position triggers (`tpsl`). */
export type OrderType = "market" | "limit";

/** A resting order to cancel, as Phoenix's trader state reports it. */
export interface CancelRef {
  priceInTicks: string;
  orderSequenceNumber: string;
}

/** Request to build one transaction: a Neutralize leg or a terminal action. */
export type BuildRequest = BuildShape & {
  /** The Neutralize play this leg belongs to, when a play ticket builds it (a label for Brace's trade log). */
  play?: PlayKind;
};

type BuildShape =
  | {
      action: "order";
      authority: Address;
      symbol: string;
      /** 0 = cross; > 0 = an existing isolated subaccount. Ignored when `isolatedCollateral` is set. */
      subaccountIndex: number;
      /** Order direction (the opposite of the position side for a cut). */
      side: "buy" | "sell";
      /** Base units. */
      size: number;
      reduceOnly: boolean;
      /** Max adverse slippage vs mid, bps (market orders). */
      slippageBps: number;
      /** Default "market". */
      orderType?: OrderType;
      /** Limit price, USD (limit orders). */
      price?: number;
      /** Limit orders only: never take liquidity. */
      postOnly?: boolean;
      /** Open a new isolated position funded with this much USDC from cross. */
      isolatedCollateral?: number;
      /** Attach position triggers (whole position) once filled. */
      takeProfit?: number | null;
      stopLoss?: number | null;
    }
  | {
      action: "transfer";
      authority: Address;
      fromSubaccount: number;
      toSubaccount: number;
      /** USD (USDC) to move. */
      amount: number;
    }
  | {
      action: "cancel";
      authority: Address;
      symbol: string;
      subaccountIndex: number;
      /** Specific orders, or "all" for every order on this market and subaccount. */
      orders: CancelRef[] | "all";
    }
  | {
      /** Take-profit / stop-loss on an open position (whole size). */
      action: "tpsl";
      authority: Address;
      symbol: string;
      subaccountIndex: number;
      /** The position's side. */
      positionSide: Side;
      takeProfit: number | null;
      stopLoss: number | null;
    }
  | { action: "deposit"; authority: Address; /** USDC */ amount: number }
  | { action: "withdraw"; authority: Address; /** USDC */ amount: number }
  /** Register and activate a Phoenix trader account (Phoenix co-signs as onboarder). */
  | { action: "activate"; authority: Address };

export type BuildAction = BuildRequest["action"];

export interface SimulationResult {
  ok: boolean;
  unitsConsumed: number | null;
  /** Human message when !ok. */
  error: string | null;
  /** Raw program error, for the details drawer. */
  rawError: string | null;
  /** Trimmed program logs. */
  logs: string[];
}

export interface BuildResult {
  /** base64 wire transaction (unsigned), ready for wallet signTransaction. */
  transaction: string;
  /**
   * Brace's record tag for this transaction (lib/stats/trades.ts): sent back
   * with the signed bytes (or, by a wallet that sends for itself, with the
   * signature) so the trade lands in Brace's internal log once confirmed.
   */
  record?: string;
  /**
   * Proof that Brace built `transaction` (an HMAC over its fee payer and
   * instructions, lib/trade/server/guard.ts). The relay sends the signed bytes
   * only if they match it, less what wallets add. Absent on deployments
   * without BRACE_ATTEST_SECRET.
   */
  buildToken?: string;
  lastValidBlockHeight: string;
  simulation: SimulationResult;
  /** What the wallet will be asked to sign, in words. */
  summary: string;
  /** Order fill estimate from the live book (order legs only). */
  fill: FillEstimate | null;
  /** Fees the trader pays for this tx, USD (exchange + builder + network). */
  fees: { exchange: number; builder: number; networkLamports: number };
  flight: { routed: boolean; builder: string | null; feeBps: number };
  metrics: { buildMs: number; rpcCalls: number; phoenixCalls: number };
  /**
   * Where the signed transaction goes: Brace's relay, or Phoenix's onboarding
   * endpoint (activation needs Phoenix's onboarder co-signature). Default "brace".
   */
  relay?: "brace" | "phoenix-onboard";
  /** Short honest notes shown in the review (e.g. triggers placed separately). */
  notes?: string[];
}

export type TxStatus =
  | { state: "confirmed"; signature: string; slot: number | null }
  /** The wallet sent it itself (sign-and-send wallets); not yet confirmed by Brace. */
  | { state: "sent"; signature: string }
  | { state: "failed"; signature: string | null; error: string }
  | { state: "expired"; signature: string };

/** What Brace's relay reports: it confirms or gives up, never just "sent". */
export type RelayStatus = Exclude<TxStatus, { state: "sent" }>;

/** A side for an order that reduces a position on `side`. */
export function reducingOrderSide(side: Side): "buy" | "sell" {
  return side === "long" ? "sell" : "buy";
}
