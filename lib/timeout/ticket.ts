/**
 * The Timeout ticket: what cutting a position for one event costs, what it
 * keeps, its worst case, and its liq odds before and after. Pure and
 * synchronous; every number the ticket shows comes from here.
 *
 * Example from the brief: a $10,000 SOL long at 20x cut to 5x for the window
 * trades $7,500 out and $7,500 back, so $15,000 at 3.5 bp = $5.25 in fees.
 */
import { computeLiqOdds, liqDistance, liquidationPrice, marginStateOf, type OddsOptions } from "@/lib/odds";
import type { EventDef, LiqOdds, Position, Side } from "@/lib/types";
import { LIMITS, PERMISSION_ACCOUNT_LEN, PLAY_ACCOUNT_LEN, rentExemptLamports, Trigger } from "./constants";
import type { PhoenixMarketKeys } from "./instructions";

const QUOTE_LOTS_PER_USD = 1_000_000n;
const LAMPORTS_PER_SOL = 1_000_000_000;
/** Base fee per signature on Solana. */
const SIGNATURE_FEE_LAMPORTS = 5_000n;

export interface TimeoutTicketOptions {
  /** Leverage to hold through the window. Default 5. */
  targetLeverage?: number;
  /** Minutes before the release the cut may fire. Default 5. */
  cutMinutesBefore?: number;
  /** Minutes after the release the restore may fire. Default 60. */
  restoreMinutesAfter?: number;
  /** Minutes a keeper has to land the restore. Default 30. */
  restoreGraceMinutes?: number;
  /**
   * Hard floor (long) or cap (short) for the cut, as a fraction of mark.
   * Wide on purpose: a reduce-only fill anywhere above the liquidation level
   * beats being liquidated, and keepers tighten it to the live book. Default 10%.
   */
  cutMaxSlippage?: number;
  /** Cap (long) or floor (short) for the restore, as a fraction of mark. Default 5%. */
  restoreMaxSlippage?: number;
  /** Restore this fraction of what is cut (0..1). Default 1. */
  restoreFraction?: number;
  /** Keeper tip per leg. Default 20,000 lamports. */
  tipPerLegLamports?: bigint;
  trigger?: Trigger;
  /** SOL/USD, for showing lamport costs in dollars. */
  solPriceUsd?: number;
  /** Odds engine options (vol override, shock mixture). */
  odds?: OddsOptions;
  /** Clock for "is the window over" (epoch ms). Default `Date.now()`. */
  nowMs?: number;
}

export interface TimeoutTicket {
  /** False when there is nothing to cut at this target. */
  actionable: boolean;
  reason: string | null;
  side: Side;
  /** Base units removed, and base lots as sent on-chain. */
  cutSize: number;
  cutBaseLots: bigint;
  restoreBaseLots: bigint;
  keptSize: number;
  keptFraction: number;
  leverageBefore: number;
  leverageAfter: number;
  distanceBefore: number;
  distanceAfter: number;
  liquidationPriceBefore: number;
  liquidationPriceAfter: number;
  oddsBefore: LiqOdds;
  oddsAfter: LiqOdds | null;
  costs: {
    /** Taker fees on both legs, USD. */
    tradingFeesUsd: number;
    /** Keeper tips for both legs, lamports (paid from the play account). */
    tipsLamports: bigint;
    /** Transaction fees the owner pays: arm (and cancel if used), lamports. */
    networkLamports: bigint;
    /** Play account rent, returned when the play closes. */
    refundableRentLamports: bigint;
    /** Phoenix permission account rent, held until the permission is closed. */
    permissionRentLamports: bigint;
    /** Fees + tips + network, USD (rent excluded: it is a deposit). */
    totalUsd: number;
  };
  /** Unix seconds, as stored on-chain. */
  schedule: {
    cutAt: number;
    windowStart: number;
    windowEnd: number;
    restoreDeadline: number;
    leadSecs: number;
    restoreGraceSecs: number;
  };
  bounds: {
    cutLimitTicks: bigint;
    restoreLimitTicks: bigint;
    cutLimitPrice: number;
    restoreLimitPrice: number;
  };
  /** Plain-language worst cases, for the ticket. */
  worstCase: string[];
  trigger: Trigger;
}

/** USD price to Phoenix ticks: price × 1e6 / (tickSize × 10^baseLotsDecimals). */
export function priceToTicks(priceUsd: number, m: Pick<PhoenixMarketKeys, "tickSize" | "baseLotsDecimals">, rounding: "floor" | "ceil"): bigint {
  if (!(priceUsd > 0)) throw new Error("price must be positive");
  // Exact decimal: scale by 1e9 first, then integer arithmetic.
  const micro = BigInt(Math.round(priceUsd * 1e9));
  let num = micro * QUOTE_LOTS_PER_USD;
  let den = 1_000_000_000n * BigInt(m.tickSize);
  const dec = 10n ** BigInt(Math.abs(m.baseLotsDecimals));
  if (m.baseLotsDecimals >= 0) den *= dec;
  else num *= dec;
  const q = num / den;
  return rounding === "ceil" && q * den !== num ? q + 1n : q;
}

export function ticksToPrice(ticks: bigint, m: Pick<PhoenixMarketKeys, "tickSize" | "baseLotsDecimals">): number {
  const dec = 10 ** Math.abs(m.baseLotsDecimals);
  const usd = (Number(ticks) * m.tickSize) / 1e6;
  return m.baseLotsDecimals >= 0 ? usd * dec : usd / dec;
}

/** Base units to base lots, rounding down. */
export function sizeToLots(size: number, baseLotsDecimals: number): bigint {
  const scaled = baseLotsDecimals >= 0 ? size * 10 ** baseLotsDecimals : size / 10 ** -baseLotsDecimals;
  return BigInt(Math.floor(scaled + 1e-9));
}

export function lotsToSize(lots: bigint, baseLotsDecimals: number): number {
  return baseLotsDecimals >= 0 ? Number(lots) / 10 ** baseLotsDecimals : Number(lots) * 10 ** -baseLotsDecimals;
}

/** The position after cutting `cutSize`, fees taken from collateral. */
export function positionAfterCut(p: Position, cutSize: number, feeUsd: number): Position {
  const size = Math.max(0, p.size - cutSize);
  const notional = size * p.markPrice;
  const collateral = p.collateral - feeUsd;
  return {
    ...p,
    id: `${p.id}:timeout`,
    size,
    notional,
    collateral,
    unrealizedPnl: p.unrealizedPnl * (p.size > 0 ? size / p.size : 0),
    leverage: collateral > 0 ? notional / collateral : Infinity,
    phoenixLiquidationPrice: null,
  };
}

export function buildTimeoutTicket(
  position: Position,
  market: Pick<PhoenixMarketKeys, "tickSize" | "baseLotsDecimals" | "takerFee">,
  event: EventDef,
  opts: TimeoutTicketOptions = {},
): TimeoutTicket {
  const target = opts.targetLeverage ?? 5;
  const trigger = opts.trigger ?? Trigger.Clock;
  const cutBefore = opts.cutMinutesBefore ?? 5;
  const restoreAfter = opts.restoreMinutesAfter ?? 60;
  const graceSecs = Math.round((opts.restoreGraceMinutes ?? 30) * 60);
  const cutSlip = opts.cutMaxSlippage ?? 0.1;
  const restoreSlip = opts.restoreMaxSlippage ?? 0.05;
  const restoreFraction = Math.min(1, Math.max(0, opts.restoreFraction ?? 1));
  const tip = opts.tipPerLegLamports ?? 20_000n;
  const solUsd = opts.solPriceUsd ?? 0;

  const leverageBefore = position.collateral > 0 ? position.notional / position.collateral : Infinity;
  const keepNotional = Math.max(0, target * position.collateral);
  const rawCut = Math.max(0, position.size - keepNotional / position.markPrice);
  const cutBaseLots = sizeToLots(rawCut, market.baseLotsDecimals);
  const cutSize = lotsToSize(cutBaseLots, market.baseLotsDecimals);
  const restoreBaseLots = BigInt(Math.floor(Number(cutBaseLots) * restoreFraction));
  const restoreSize = lotsToSize(restoreBaseLots, market.baseLotsDecimals);

  const cutFee = cutSize * position.markPrice * market.takerFee;
  const restoreFee = restoreSize * position.markPrice * market.takerFee;
  const after = positionAfterCut(position, cutSize, cutFee);

  const before = marginStateOf(position);
  const distanceBefore = liqDistance(before);
  const distanceAfter = cutSize > 0 ? liqDistance(marginStateOf(after)) : distanceBefore;
  const oddsBefore = computeLiqOdds(position, event, opts.odds);
  const oddsAfter = cutSize > 0 && after.size > 0 ? computeLiqOdds(after, event, opts.odds) : null;

  const releaseSecs = Math.floor(event.releaseAt / 1000);
  const leadSecs = trigger === Trigger.Odds ? Math.min(LIMITS.maxAttestedLeadSecs, cutBefore * 60) : 0;
  const windowStart = releaseSecs - (trigger === Trigger.Odds ? 0 : cutBefore * 60);
  const windowEnd = releaseSecs + restoreAfter * 60;
  const isLong = position.side === "long";
  // Cut sells a long (floor) or buys a short (cap); the restore does the reverse.
  const cutLimitPrice = position.markPrice * (isLong ? 1 - cutSlip : 1 + cutSlip);
  const restoreLimitPrice = position.markPrice * (isLong ? 1 + restoreSlip : 1 - restoreSlip);
  const cutLimitTicks = priceToTicks(cutLimitPrice, market, isLong ? "ceil" : "floor");
  const restoreLimitTicks = priceToTicks(restoreLimitPrice, market, isLong ? "floor" : "ceil");

  const tipsLamports = tip * 2n;
  const networkLamports = SIGNATURE_FEE_LAMPORTS;
  const lamportsUsd = (l: bigint) => (Number(l) / LAMPORTS_PER_SOL) * solUsd;

  let reason: string | null = null;
  if (position.size <= 0) reason = "No open position.";
  else if (leverageBefore <= target) reason = `Already at ${leverageBefore.toFixed(1)}x, at or under the ${target}x target.`;
  else if (cutBaseLots === 0n) reason = "The cut is smaller than one lot.";
  else if (windowEnd * 1000 <= (opts.nowMs ?? Date.now())) reason = "The event window is over.";

  const sym = position.symbol;
  const worstCase = [
    `If the cut finds no fill above ${fmtPrice(cutLimitPrice)}, nothing is sold and the position rides the print at ${leverageBefore.toFixed(1)}x.`,
    `If price runs past ${fmtPrice(restoreLimitPrice)} after the print, the restore does not fill and you stay at ${target}x until you add size back yourself.`,
    `During the window you hold ${fmtSize(after.size)} ${sym} instead of ${fmtSize(position.size)}: a move in your favour pays about ${Math.round((after.size / position.size) * 100)}% of what it would have.`,
  ];
  if (position.marginMode === "cross") {
    worstCase.push("Cross margin: other positions on this account still move your liquidation level.");
  }

  return {
    actionable: reason === null,
    reason,
    side: position.side,
    cutSize,
    cutBaseLots,
    restoreBaseLots,
    keptSize: after.size,
    keptFraction: position.size > 0 ? after.size / position.size : 0,
    leverageBefore,
    leverageAfter: after.leverage,
    distanceBefore,
    distanceAfter,
    liquidationPriceBefore: liquidationPrice(position.markPrice, position.side, distanceBefore),
    liquidationPriceAfter: liquidationPrice(position.markPrice, position.side, distanceAfter),
    oddsBefore,
    oddsAfter,
    costs: {
      tradingFeesUsd: cutFee + restoreFee,
      tipsLamports,
      networkLamports,
      refundableRentLamports: rentExemptLamports(PLAY_ACCOUNT_LEN),
      permissionRentLamports: rentExemptLamports(PERMISSION_ACCOUNT_LEN),
      totalUsd: cutFee + restoreFee + lamportsUsd(tipsLamports + networkLamports),
    },
    schedule: {
      cutAt: windowStart - leadSecs,
      windowStart,
      windowEnd,
      restoreDeadline: windowEnd + graceSecs,
      leadSecs,
      restoreGraceSecs: graceSecs,
    },
    bounds: {
      cutLimitTicks,
      restoreLimitTicks,
      cutLimitPrice: ticksToPrice(cutLimitTicks, market),
      restoreLimitPrice: ticksToPrice(restoreLimitTicks, market),
    },
    worstCase,
    trigger,
  };
}

function fmtPrice(p: number): string {
  return `$${p >= 100 ? p.toFixed(2) : p.toPrecision(4)}`;
}

function fmtSize(s: number): string {
  return s >= 100 ? s.toFixed(0) : s.toPrecision(3);
}
