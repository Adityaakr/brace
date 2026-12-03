/**
 * Neutralize ticket math: Timeout, Shield, Hedge and Floor.
 *
 * Pure functions from (position, market, event window, live book) to a priced
 * Ticket. Cheap enough to rerun on every slider tick in the browser: one book
 * walk per leg plus two touch-odds evaluations.
 */
import type { EventDef, Market, Position } from "@/lib/types";
import { walkBook } from "./book";
import { liqGeometry, touchOdds, type TouchOddsFn, type WindowModel } from "./liq";
import {
  reducingOrderSide,
  type CostBreakdown,
  type LiqGeometry,
  type OddsPair,
  type Orderbook,
  type PlayLeg,
  type Ticket,
  type Trigger,
} from "./types";

export interface TicketContext {
  position: Pick<
    Position,
    | "id"
    | "symbol"
    | "side"
    | "size"
    | "markPrice"
    | "notional"
    | "collateral"
    | "maintenanceRate"
    | "marginMode"
    | "subaccountIndex"
  >;
  market: Pick<Market, "takerFee">;
  event: Pick<EventDef, "id" | "releaseAt" | "short">;
  model: WindowModel;
  book?: Pick<Orderbook, "bids" | "asks" | "mid"> | null;
  /** Flight builder fee, bps of notional, per order. */
  builderFeeBps: number;
  /** SOL price in USD, to price network fees. */
  solUsd: number;
  /** Lamports per transaction (base + priority), default 15_000. */
  lamportsPerTx?: number;
  /** Cross positions: account total maintenance margin (all positions at mark). */
  accountMaintenanceMargin?: number;
  /** USDC free to move out of the cross account (for Shield). */
  crossFreeCollateral?: number;
  odds?: TouchOddsFn;
}

const MINUTE = 60_000;
/** Stress move used for "worst case": a 3-sigma window move (diffusion + jump). */
const STRESS_SIGMAS = 3;

export function stressMove(model: WindowModel): number {
  const T = model.windowMinutes / (365 * 24 * 60);
  return STRESS_SIGMAS * Math.sqrt(model.annualVol ** 2 * T + model.jumpSd ** 2);
}

function geometryWithOdds(
  ctx: TicketContext,
  notional: number,
  collateral: number,
  maintenanceMargin?: number,
): LiqGeometry & OddsPair {
  const g = liqGeometry({
    side: ctx.position.side,
    mark: ctx.position.markPrice,
    notional,
    collateral,
    maintenanceRate: ctx.position.maintenanceRate,
    maintenanceMargin,
  });
  const odds = (ctx.odds ?? touchOdds)(ctx.position.side, g.distance, ctx.model);
  return { ...g, ...odds };
}

/** Collateral that liquidation would take: isolated = the subaccount, cross = the account. */
function lossAt(notional: number, collateral: number, distance: number, stress: number): number {
  return stress >= distance ? collateral : notional * stress;
}

function totals(c: Omit<CostBreakdown, "total">): CostBreakdown {
  return { ...c, total: c.exchangeFees + c.builderFees + c.impact + c.network + c.premium };
}

function networkUsd(ctx: TicketContext, txs: number): number {
  return (txs * (ctx.lamportsPerTx ?? 15_000) * ctx.solUsd) / 1e9;
}

function beforeState(ctx: TicketContext) {
  const p = ctx.position;
  const mm = p.marginMode === "cross" ? ctx.accountMaintenanceMargin : undefined;
  return geometryWithOdds(ctx, p.notional, p.collateral, mm);
}

function fmtUsd(n: number): string {
  return n >= 100 ? `$${Math.round(n).toLocaleString("en-US")}` : `$${n.toFixed(2)}`;
}

export interface TimeoutOptions {
  /** Leverage to cut to for the window. */
  targetLeverage: number;
  /** Cut trigger; default: clock, 5 minutes before the release. */
  cut?: Trigger;
  /** Restore trigger; default: clock, at the end of the event window. */
  restore?: Trigger;
  /** Slippage cap per leg, bps. */
  slippageBps?: number;
}

/**
 * Timeout: cut to `targetLeverage` before the print (reduce-only market
 * order), restore the same size after the window (bounded by what was cut).
 */
export function timeoutTicket(ctx: TicketContext, opts: TimeoutOptions): Ticket {
  const p = ctx.position;
  const before = beforeState(ctx);
  const leverage = p.collateral > 0 ? p.notional / p.collateral : Infinity;
  const target = Math.max(0, opts.targetLeverage);
  const keepFraction = leverage > 0 && Number.isFinite(leverage) ? Math.min(1, target / leverage) : 0;
  const cutFraction = 1 - keepFraction;
  const cutSize = p.size * cutFraction;
  const cutNotional = p.notional * cutFraction;
  const slippageBps = opts.slippageBps ?? 50;

  const cutSide = reducingOrderSide(p.side);
  const restoreSide = cutSide === "buy" ? "sell" : "buy";
  const cutFill = ctx.book && cutSize > 0 ? walkBook(ctx.book, cutSide, cutSize, slippageBps) : null;
  const restoreFill = ctx.book && cutSize > 0 ? walkBook(ctx.book, restoreSide, cutSize, slippageBps) : null;

  const exchangeFees = 2 * cutNotional * ctx.market.takerFee;
  const builderFees = (2 * cutNotional * ctx.builderFeeBps) / 10_000;
  const impact = cutNotional * ((cutFill?.impact ?? 0) + (restoreFill?.impact ?? 0));
  const cost = totals({ exchangeFees, builderFees, impact, network: networkUsd(ctx, 2), premium: 0 });

  const newNotional = p.notional - cutNotional;
  const mmAfter =
    p.marginMode === "cross" && ctx.accountMaintenanceMargin !== undefined
      ? ctx.accountMaintenanceMargin - p.maintenanceRate * cutNotional
      : undefined;
  // Fees on the cut leave the collateral; the restore's fee lands after the window.
  const collateralAfter = p.collateral - cutNotional * (ctx.market.takerFee + ctx.builderFeeBps / 10_000);
  const after = geometryWithOdds(ctx, newNotional, collateralAfter, mmAfter);

  const stress = stressMove(ctx.model);
  const worstCaseWithout = lossAt(p.notional, p.collateral, before.distance, stress);
  const worstCase = lossAt(newNotional, collateralAfter, after.distance, stress) + cost.total;

  const release = ctx.event.releaseAt;
  const cutTrigger: Trigger = opts.cut ?? { kind: "clock", at: release - 5 * MINUTE };
  const windowEnd = release + (ctx.model.windowMinutes - ctx.model.releaseOffsetMinutes) * MINUTE;
  const restoreTrigger: Trigger = opts.restore ?? { kind: "clock", at: windowEnd };

  const legs: PlayLeg[] =
    cutSize > 0
      ? [
          {
            id: `${p.id}:cut`,
            kind: "cut",
            label: `Cut ${Math.round(cutFraction * 100)}% to ${target.toFixed(1)}x`,
            trigger: cutTrigger,
            order: { side: cutSide, size: cutSize, reduceOnly: true },
          },
          {
            id: `${p.id}:restore`,
            kind: "restore",
            label: "Restore the size you cut",
            trigger: restoreTrigger,
            order: { side: restoreSide, size: cutSize, reduceOnly: false },
          },
        ]
      : [];

  const caveats = [
    "Restoring buys back at the post-print price: you sit out the cut share of the move, in both directions.",
    "Each leg needs your wallet's approval when it fires; keep Brace open or come back at the restore time.",
  ];
  if (cutFill && !cutFill.complete) {
    caveats.unshift(`The visible book fills only ${cutFill.filled.toPrecision(3)} of ${cutSize.toPrecision(3)} ${p.symbol} inside your slippage cap.`);
  }
  if (p.marginMode === "cross") {
    caveats.push("Cross margin: odds move this market alone, other positions held at mark.");
  }

  return {
    play: "timeout",
    positionId: p.id,
    eventId: ctx.event.id,
    executable: cutSize > 0,
    blockedReason: cutSize > 0 ? null : "Already at or below the target leverage.",
    headline: `Sit out ${ctx.event.short} at ${target.toFixed(1)}x for ${fmtUsd(cost.total)}`,
    cost,
    keep: `You keep ${Math.round(keepFraction * 100)}% of your size through the print and all of it after the restore.`,
    worstCase,
    worstCaseWithout,
    before,
    after,
    legs,
    caveats,
  };
}

export interface ShieldOptions {
  /** USDC to move from cross into the isolated subaccount for the window. */
  amount: number;
  shield?: Trigger;
  unshield?: Trigger;
}

/**
 * Shield: move idle cross collateral into an isolated position for the window
 * and back after. No trading, so no exchange fees; liq odds fall because the
 * same notional now has more collateral. Isolated positions only.
 */
export function shieldTicket(ctx: TicketContext, opts: ShieldOptions): Ticket {
  const p = ctx.position;
  const before = beforeState(ctx);
  const free = Math.max(0, ctx.crossFreeCollateral ?? 0);
  const amount = Math.max(0, Math.min(opts.amount, free));
  const isolated = p.marginMode === "isolated" && p.subaccountIndex > 0;
  const cost = totals({ exchangeFees: 0, builderFees: 0, impact: 0, network: networkUsd(ctx, 2), premium: 0 });
  const after = geometryWithOdds(ctx, p.notional, p.collateral + amount);
  const stress = stressMove(ctx.model);
  const worstCaseWithout = lossAt(p.notional, p.collateral, before.distance, stress);
  const worstCase = lossAt(p.notional, p.collateral + amount, after.distance, stress) + cost.total;
  const release = ctx.event.releaseAt;
  const windowEnd = release + (ctx.model.windowMinutes - ctx.model.releaseOffsetMinutes) * MINUTE;

  let blockedReason: string | null = null;
  if (!isolated) blockedReason = "Shield tops up isolated positions; this one already shares the cross account.";
  else if (free <= 0) blockedReason = "No free USDC in your cross account to move in.";
  else if (amount <= 0) blockedReason = "Choose an amount to move.";

  return {
    play: "shield",
    positionId: p.id,
    eventId: ctx.event.id,
    executable: blockedReason === null,
    blockedReason,
    headline: `Add ${fmtUsd(amount)} of margin through ${ctx.event.short}, no trading fees`,
    cost,
    keep: "You keep your full size through the print. The margin goes back to your cross account after.",
    worstCase,
    worstCaseWithout,
    before,
    after,
    legs: blockedReason
      ? []
      : [
          {
            id: `${p.id}:shield`,
            kind: "shield",
            label: `Move ${fmtUsd(amount)} USDC into the ${p.symbol} position`,
            trigger: opts.shield ?? { kind: "clock", at: release - 5 * MINUTE },
            amount,
          },
          {
            id: `${p.id}:unshield`,
            kind: "unshield",
            label: "Move the spare margin back to cross",
            trigger: opts.unshield ?? { kind: "clock", at: windowEnd },
            amount,
          },
        ],
    caveats: [
      "If the move is big enough you can still be liquidated, and then the added margin is lost too.",
      "Moving margin back only succeeds while the position stays within its initial-margin limit.",
    ],
  };
}

/** A priced cover quote from an event/price-contract venue (brace-markets). */
export interface CoverQuote {
  venue: string;
  marketId: string;
  title: string;
  /** Outcome bought, e.g. "Hike > 25 bp" or "SOL below 62.50 at 5pm". */
  outcome: string;
  contracts: number;
  /** All-in premium, USD, venue fees included. */
  premium: number;
  /** Payout if the outcome lands (hedge) or the ladder's max payout (floor). */
  payout: number;
  /** Probability implied by the ask, for context. */
  impliedProbability: number;
  executable: boolean;
  blockedReason: string | null;
  expiresAt: number | null;
}

/**
 * Hedge: keep full size, buy the outcome that pays if the event goes against
 * you. Liq odds on the perp do not change; the payout offsets the loss.
 */
export function hedgeTicket(ctx: TicketContext, quote: CoverQuote | null): Ticket {
  return coverTicket("hedge", ctx, quote);
}

/** Floor: a ladder of price contracts that caps the loss until expiry. */
export function floorTicket(ctx: TicketContext, quote: CoverQuote | null): Ticket {
  return coverTicket("floor", ctx, quote);
}

function coverTicket(play: "hedge" | "floor", ctx: TicketContext, quote: CoverQuote | null): Ticket {
  const p = ctx.position;
  const before = beforeState(ctx);
  const stress = stressMove(ctx.model);
  const worstCaseWithout = lossAt(p.notional, p.collateral, before.distance, stress);
  const premium = quote?.premium ?? 0;
  const cost = totals({ exchangeFees: 0, builderFees: 0, impact: 0, network: networkUsd(ctx, 1), premium });
  const worstCase = quote ? Math.max(0, worstCaseWithout - quote.payout) + cost.total : worstCaseWithout;
  const blockedReason = quote
    ? quote.executable
      ? null
      : (quote.blockedReason ?? "Quote only: buying is not available here.")
    : "No live quote for this event yet.";
  return {
    play,
    positionId: p.id,
    eventId: ctx.event.id,
    executable: quote?.executable ?? false,
    blockedReason,
    headline: quote
      ? `${play === "hedge" ? "Hedge" : "Floor"}: ${quote.outcome} for ${fmtUsd(cost.total)}`
      : play === "hedge"
        ? "Hedge the shock outcome"
        : "Floor your loss with a price ladder",
    cost,
    keep:
      play === "hedge"
        ? `You keep your full size. ${quote ? `${fmtUsd(quote.payout)} pays out if ${quote.outcome}.` : ""}`.trim()
        : `You keep your full size. ${quote ? `The ladder pays up to ${fmtUsd(quote.payout)} at expiry.` : ""}`.trim(),
    worstCase,
    worstCaseWithout,
    before,
    after: before,
    legs: quote
      ? [
          {
            id: `${p.id}:${play}`,
            kind: "buy-cover",
            label: `Buy ${quote.contracts.toLocaleString("en-US")} × ${quote.outcome} on ${quote.venue}`,
            trigger: { kind: "now" },
          },
        ]
      : [],
    caveats:
      play === "hedge"
        ? [
            "Liq odds on the perp do not change: the payout offsets the loss only if this outcome lands.",
            "Basis risk: a move caused by the statement or press conference is not covered by a decision contract.",
          ]
        : [
            "The ladder pays at expiry: a wick that liquidates you and then recovers pays nothing.",
            "Liq odds on the perp do not change; the floor caps the loss whatever the cause.",
          ],
  };
}

/** Margin to add so the position reaches `targetDistance` (isolated), capped at `free`. */
export function shieldAmountFor(
  ctx: Pick<TicketContext, "position">,
  targetDistance: number,
  free: number,
): number {
  const p = ctx.position;
  const m = p.maintenanceRate;
  // Invert x = (C − mN)/(N(1 ∓ m)) for C.
  const needed = targetDistance * p.notional * (p.side === "long" ? 1 - m : 1 + m) + m * p.notional;
  return Math.max(0, Math.min(free, needed - p.collateral));
}
