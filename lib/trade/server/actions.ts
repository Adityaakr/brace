/**
 * Instruction plans for every terminal action: what goes into one
 * transaction, in words and in instructions. `build.ts` compiles, budgets and
 * simulates whatever a plan returns, so every action shares one safety path
 * (simulate first, the user signs, nothing server-held).
 *
 * Where Phoenix's own instruction API already knows the answer (isolated
 * entries that allocate a subaccount, position triggers that may need their
 * collection account created) the plan asks it, exactly as Phoenix's app
 * does; everything else is built locally from the cached exchange snapshot.
 */
import { OrderFlags, Side, orderPriceUsdToTicksWithMarketParams } from "@ellipsis-labs/rise";
import { AccountRole, address, type Instruction } from "@solana/kit";
import { walkBook } from "../book";
import type { TradeConfig } from "../config";
import type { BuildRequest, FillEstimate, Orderbook } from "../types";
import type { TradeDescriptor } from "@/lib/stats/trades";
import { TradeError } from "./errors";
import { exchangeSnapshot, marketFor, orderbook, type PhoenixMetrics, type SnapshotMarket } from "./phoenix";

type PhoenixState = ReturnType<typeof import("./phoenix").phoenix>;

/** Compute limits per action, from measured usage × ~1.4 (see docs/PERF.md). Raised once on a near miss. */
export const CU_LIMIT = {
  order: 200_000,
  flightOrder: 260_000,
  transfer: 120_000,
  limit: 280_000,
  isolated: 420_000,
  cancel: 120_000,
  tpsl: 200_000,
  deposit: 160_000,
  withdraw: 260_000,
  activate: 220_000,
} as const;

export interface Plan {
  ixs: Instruction[];
  summary: string;
  cuLimit: number;
  fill: FillEstimate | null;
  exchangeFee: number;
  builderFee: number;
  /** Accounts the priority-fee estimate should look at. */
  writableHint: string[];
  routed: boolean;
  relay: "brace" | "phoenix-onboard";
  notes: string[];
  /** What this transaction is, for Brace's trade log (lib/stats/trades.ts). */
  record: TradeDescriptor | null;
}

export interface PlanContext {
  authority: string;
  config: TradeConfig;
  px: PhoenixState;
  phx: PhoenixMetrics;
  routed: boolean;
  /** Injected for tests; defaults to fetch. */
  fetchImpl?: typeof fetch;
}

/** Floor `size` to the market's lot precision and render it for the SDK. */
export function toLotString(size: number, baseLotsDecimals: number): string {
  const scale = 10 ** baseLotsDecimals;
  const lots = Math.floor(size * scale + 1e-9);
  return (lots / scale).toFixed(baseLotsDecimals);
}

function toLots(size: number, baseLotsDecimals: number): bigint {
  return BigInt(Math.floor(size * 10 ** baseLotsDecimals + 1e-9));
}

function usdAtoms(amount: number): bigint {
  return BigInt(Math.floor(amount * 1e6 + 1e-6));
}

function ticks(market: SnapshotMarket, priceUsd: number, side: "buy" | "sell") {
  return orderPriceUsdToTicksWithMarketParams(
    priceUsd.toFixed(8),
    { tickSize: BigInt(market.tickSize as unknown as number), baseLotsDecimals: market.baseLotsDecimals } as never,
    side === "buy" ? Side.Bid : Side.Ask,
  );
}

function checkSub(i: number) {
  if (!Number.isInteger(i) || i < 0 || i > 255) throw new TradeError("Bad subaccount index.");
}

function checkUsd(n: number, what: string, max = 10_000_000) {
  if (!(n > 0) || !Number.isFinite(n)) throw new TradeError(`${what} must be positive.`);
  if (n > max) throw new TradeError(`${what} is too large.`);
}

async function activeMarket(ctx: PlanContext, symbol: string): Promise<SnapshotMarket> {
  const market = await marketFor(ctx.px, symbol, ctx.phx);
  if (!market) throw new TradeError(`Phoenix has no ${symbol} market.`, 404, "unknown_market");
  if (market.marketStatus !== "active") {
    throw new TradeError(`${market.symbol} is ${market.marketStatus} on Phoenix right now.`, 409, "market_inactive");
  }
  return market;
}

async function liveBook(ctx: PlanContext, symbol: string): Promise<Orderbook> {
  return orderbook(ctx.config, symbol, ctx.phx).catch((e: unknown) => {
    if (e instanceof Error && /HTTP 429/.test(e.message)) {
      throw new TradeError("Phoenix is rate-limiting requests right now. Try again in a few seconds.", 503, "upstream_busy");
    }
    throw e;
  });
}

const fmt = (n: number, d = 4) => (Number.isFinite(n) ? n.toFixed(d) : "—");
const usd = (n: number) => `$${n.toFixed(2)}`;

/** Default worst fill for a fired trigger, beyond the trigger price. */
export const TRIGGER_SLIPPAGE_BPS = 100;

/**
 * Position triggers in Phoenix's API shape: the closing side, greater/less by
 * direction, and an execution limit `slippageBps` beyond the trigger (the
 * worst price the IOC may fill at once it fires).
 */
export function triggerPair(
  positionSide: "long" | "short",
  takeProfit: number | null,
  stopLoss: number | null,
  slippageBps = TRIGGER_SLIPPAGE_BPS,
) {
  const close = positionSide === "long" ? "sell" : "buy";
  const slip = slippageBps / 10_000;
  const leg = (p: number | null) =>
    p && p > 0 ? { side: close, triggerPrice: p, executionPrice: +(close === "sell" ? p * (1 - slip) : p * (1 + slip)).toPrecision(10) } : null;
  const tp = leg(takeProfit);
  const sl = leg(stopLoss);
  return positionSide === "long" ? { greaterTrigger: tp, lessTrigger: sl } : { greaterTrigger: sl, lessTrigger: tp };
}

/** Reject TP/SL on the wrong side of the reference price before Phoenix does, in words. */
export function checkTriggers(positionSide: "long" | "short", ref: number, takeProfit: number | null, stopLoss: number | null) {
  if (takeProfit != null && takeProfit > 0) {
    if (positionSide === "long" ? takeProfit <= ref : takeProfit >= ref) {
      throw new TradeError(`Take profit must be ${positionSide === "long" ? "above" : "below"} the price (${fmt(ref)}).`);
    }
  }
  if (stopLoss != null && stopLoss > 0) {
    if (positionSide === "long" ? stopLoss >= ref : stopLoss <= ref) {
      throw new TradeError(`Stop loss must be ${positionSide === "long" ? "below" : "above"} the price (${fmt(ref)}).`);
    }
  }
}

function plan(p: Partial<Plan> & Pick<Plan, "ixs" | "summary" | "cuLimit">): Plan {
  return {
    fill: null,
    exchangeFee: 0,
    builderFee: 0,
    writableHint: [],
    routed: false,
    relay: "brace",
    notes: [],
    record: null,
    ...p,
  };
}

/** The trade-log descriptor of an order leg, with its builder tag when Flight routes it. */
function orderRecord(
  ctx: PlanContext,
  routed: boolean,
  o: Required<Pick<TradeDescriptor, "market" | "side" | "size" | "price" | "notional" | "orderType">> & { reduceOnly: boolean },
): TradeDescriptor {
  return {
    venue: "phoenix",
    kind: "order",
    ...o,
    builder: routed ? ctx.config.builderAuthority : null,
    builderFeeBps: routed ? ctx.config.builderFeeBps : 0,
  };
}

export async function planFor(req: BuildRequest, ctx: PlanContext): Promise<Plan> {
  switch (req.action) {
    case "order":
      return req.orderType === "limit" ? planLimit(req, ctx) : planMarket(req, ctx);
    case "transfer":
      return planTransfer(req, ctx);
    case "cancel":
      return planCancel(req, ctx);
    case "tpsl":
      return planTpsl(req, ctx);
    case "deposit":
      return planDeposit(req, ctx);
    case "withdraw":
      return planWithdraw(req, ctx);
    case "activate":
      return planActivate(req, ctx);
  }
}

type OrderReq = Extract<BuildRequest, { action: "order" }>;

function checkOrder(req: OrderReq, ctx: PlanContext) {
  if (!(req.size > 0) || !Number.isFinite(req.size)) throw new TradeError("Order size must be positive.");
  if (req.isolatedCollateral === undefined) checkSub(req.subaccountIndex);
  else checkUsd(req.isolatedCollateral, "Isolated margin");
  const slippageBps = Math.round(req.slippageBps);
  if (!(slippageBps >= 1 && slippageBps <= ctx.config.maxSlippageBps)) {
    throw new TradeError(`Slippage cap must be between 1 and ${ctx.config.maxSlippageBps} bps.`);
  }
  return slippageBps;
}

async function attachTriggers(
  ctx: PlanContext,
  req: OrderReq,
  market: SnapshotMarket,
  subaccountIndex: number,
  isIsolated: boolean,
): Promise<{ ixs: Instruction[]; notes: string[] }> {
  const tp = req.takeProfit ?? null;
  const sl = req.stopLoss ?? null;
  if (!tp && !sl) return { ixs: [], notes: [] };
  const positionSide = req.side === "buy" ? "long" : "short";
  try {
    const out = await ctx.px.client.api.orders().placePositionConditionalOrder({
      authority: ctx.authority,
      traderPdaIndex: 0,
      traderSubaccountIndex: subaccountIndex,
      isIsolated,
      symbol: market.symbol,
      sizePercent: 100,
      ...triggerPair(positionSide, tp, sl),
    } as never);
    ctx.phx.calls++;
    return { ixs: out as unknown as Instruction[], notes: [] };
  } catch {
    return { ixs: [], notes: ["TP/SL could not ride in the same transaction; set it from the position row once this fills."] };
  }
}

async function planMarket(req: OrderReq, ctx: PlanContext): Promise<Plan> {
  const slippageBps = checkOrder(req, ctx);
  const market = await activeMarket(ctx, req.symbol);
  const lotStr = toLotString(req.size, market.baseLotsDecimals);
  if (Number(lotStr) <= 0) throw new TradeError("That size rounds to zero lots on this market.");
  const size = Number(lotStr);

  const book = await liveBook(ctx, market.symbol);
  const fill = walkBook(book, req.side, size, slippageBps);
  if (fill.filled <= 0) {
    throw new TradeError("No liquidity inside your slippage cap right now. Raise the cap or try a smaller size.", 409, "no_liquidity");
  }
  const ref = Number.isFinite(fill.avgPrice) ? fill.avgPrice : (book.mid ?? 0);
  if (req.takeProfit || req.stopLoss) checkTriggers(req.side === "buy" ? "long" : "short", ref, req.takeProfit ?? null, req.stopLoss ?? null);
  const notional = size * ref;
  const exchangeFee = notional * market.takerFee;
  const builderFee = ctx.routed ? (notional * ctx.config.builderFeeBps) / 10_000 : 0;
  const record = orderRecord(ctx, ctx.routed, { market: market.symbol, side: req.side, size, price: ref, notional, orderType: "market", reduceOnly: req.reduceOnly });
  const verb = req.side === "buy" ? "Buy" : "Sell";
  const capText = `limit ${fmt(fill.limitPrice)} (${slippageBps} bp cap)`;

  if (req.isolatedCollateral !== undefined) {
    // New isolated position: Phoenix allocates the subaccount, funds it from
    // cross and places the IOC (plus triggers) in one bundle.
    const ixs = (await ctx.px.client.api.orders().placeIsolatedMarketOrder({
      authority: ctx.authority,
      symbol: market.symbol,
      side: req.side,
      numBaseLots: Number(toLots(size, market.baseLotsDecimals)),
      transferAmount: Number(usdAtoms(req.isolatedCollateral)),
      maxPriceInTicks: Number(ticks(market, fill.limitPrice, req.side)),
      isReduceOnly: req.reduceOnly,
      // The trader chose isolated explicitly; a cross position in the same market stays separate.
      allowCrossAndIsolatedForAsset: true,
      ...(req.takeProfit || req.stopLoss
        ? { sizePercent: 100, ...triggerPair(req.side === "buy" ? "long" : "short", req.takeProfit ?? null, req.stopLoss ?? null) }
        : {}),
    } as never)) as unknown as Instruction[];
    ctx.phx.calls++;
    return plan({
      ixs,
      fill,
      exchangeFee,
      builderFee,
      routed: ctx.routed,
      cuLimit: CU_LIMIT.isolated,
      writableHint: [market.marketPubkey],
      record,
      summary: `${verb} ${lotStr} ${market.symbol} at market, isolated with ${usd(req.isolatedCollateral)} margin, ${capText}${
        req.takeProfit || req.stopLoss ? ", with TP/SL" : ""
      }`,
    });
  }

  const orderPacket = await ctx.px.client.orderPackets.buildMarketOrderPacket({
    symbol: market.symbol,
    side: req.side === "buy" ? Side.Bid : Side.Ask,
    baseUnits: lotStr,
    priceLimitUsd: fill.limitPrice.toFixed(8),
    orderFlags: req.reduceOnly ? OrderFlags.ReduceOnly : OrderFlags.None,
  });
  const ix = await ctx.px.client.ixs.buildPlaceMarketOrder({
    authority: ctx.authority as never,
    symbol: market.symbol as never,
    orderPacket,
    traderPdaIndex: 0,
    traderSubaccountIndex: req.subaccountIndex,
  });
  const trig = await attachTriggers(ctx, req, market, req.subaccountIndex, req.subaccountIndex > 0);
  return plan({
    ixs: [ix as Instruction, ...trig.ixs],
    fill,
    exchangeFee,
    builderFee,
    routed: ctx.routed,
    cuLimit: (ctx.routed ? CU_LIMIT.flightOrder : CU_LIMIT.order) + (trig.ixs.length ? CU_LIMIT.tpsl : 0),
    writableHint: [market.marketPubkey],
    notes: trig.notes,
    record,
    summary: `${verb} ${lotStr} ${market.symbol} at market${req.reduceOnly ? " (reduce-only)" : ""}, ${capText}${
      ctx.routed ? ", routed via Flight" : ""
    }${trig.ixs.length ? ", with TP/SL" : ""}`,
  });
}

async function planLimit(req: OrderReq, ctx: PlanContext): Promise<Plan> {
  checkOrder(req, ctx);
  const price = req.price ?? NaN;
  if (!(price > 0) || !Number.isFinite(price)) throw new TradeError("Limit price must be positive.");
  const market = await activeMarket(ctx, req.symbol);
  const lotStr = toLotString(req.size, market.baseLotsDecimals);
  if (Number(lotStr) <= 0) throw new TradeError("That size rounds to zero lots on this market.");
  const size = Number(lotStr);
  const book = await liveBook(ctx, market.symbol);
  const bestAsk = book.asks[0]?.[0];
  const bestBid = book.bids[0]?.[0];
  const crosses = req.side === "buy" ? bestAsk !== undefined && price >= bestAsk : bestBid !== undefined && price <= bestBid;
  if (req.postOnly && crosses) {
    throw new TradeError(
      `A post-only ${req.side} at ${fmt(price)} would take liquidity (best ${req.side === "buy" ? "ask" : "bid"} ${fmt(
        (req.side === "buy" ? bestAsk : bestBid) ?? NaN,
      )}). Move the price or turn post-only off.`,
    );
  }
  if (book.mid && Math.abs(price / book.mid - 1) > 0.5) {
    throw new TradeError(`That limit is more than 50% away from the mid (${fmt(book.mid)}). Check the price.`);
  }
  const notional = size * price;
  const exchangeFee = notional * (crosses ? market.takerFee : market.makerFee);
  // Flight wraps every order but post-only ones, which stay native Phoenix instructions with no builder fee.
  const routed = ctx.routed && !req.postOnly;
  const builderFee = routed ? (notional * ctx.config.builderFeeBps) / 10_000 : 0;
  const record = orderRecord(ctx, routed, { market: market.symbol, side: req.side, size, price, notional, orderType: req.postOnly ? "post-only" : "limit", reduceOnly: req.reduceOnly });
  const verb = req.side === "buy" ? "Buy" : "Sell";
  const flags = [req.postOnly ? "post-only" : null, req.reduceOnly ? "reduce-only" : null].filter(Boolean).join(", ");

  if (req.isolatedCollateral !== undefined) {
    const ixs = (await ctx.px.client.api.orders().placeIsolatedLimitOrder({
      authority: ctx.authority,
      symbol: market.symbol,
      side: req.side,
      priceInTicks: Number(ticks(market, price, req.side)),
      numBaseLots: Number(toLots(size, market.baseLotsDecimals)),
      transferAmount: Number(usdAtoms(req.isolatedCollateral)),
      isPostOnly: !!req.postOnly,
      isReduceOnly: req.reduceOnly,
      allowCrossAndIsolatedForAsset: true,
      // Keep the margin with the resting order; it returns to cross if cancelled.
      skipTransferToParent: true,
    } as never)) as unknown as Instruction[];
    ctx.phx.calls++;
    return plan({
      ixs,
      exchangeFee,
      builderFee,
      routed,
      cuLimit: CU_LIMIT.isolated,
      writableHint: [market.marketPubkey],
      record,
      summary: `${verb} ${lotStr} ${market.symbol} limit ${fmt(price)}, isolated with ${usd(req.isolatedCollateral)} margin${flags ? ` (${flags})` : ""}`,
      notes: req.takeProfit || req.stopLoss ? ["Set TP/SL from the position row once the order fills."] : [],
    });
  }

  const side = req.side === "buy" ? Side.Bid : Side.Ask;
  const orderFlags = req.reduceOnly ? OrderFlags.ReduceOnly : OrderFlags.None;
  const target = {
    authority: ctx.authority as never,
    symbol: market.symbol as never,
    traderPdaIndex: 0,
    traderSubaccountIndex: req.subaccountIndex,
  };
  const ix = req.postOnly
    ? await ctx.px.client.ixs.buildPlacePostOnlyOrder({
        ...target,
        orderPacket: {
          side,
          priceInTicks: ticks(market, price, req.side),
          numBaseLots: toLots(size, market.baseLotsDecimals),
          clientOrderId: 0n,
          slide: false,
          lastValidSlot: null,
          orderFlags,
          cancelExisting: false,
        } as never,
      })
    : await ctx.px.client.ixs.buildPlaceLimitOrder({
        ...target,
        orderPacket: await ctx.px.client.orderPackets.buildLimitOrderPacket({
          symbol: market.symbol,
          side,
          priceUsd: price.toFixed(8),
          baseUnits: lotStr,
          orderFlags,
        }),
      });
  const flow = { instructions: [ix] };
  return plan({
    ixs: flow.instructions as Instruction[],
    exchangeFee,
    builderFee,
    routed,
    cuLimit: CU_LIMIT.limit,
    writableHint: [market.marketPubkey],
    record,
    summary: `${verb} ${lotStr} ${market.symbol} limit ${fmt(price)}${flags ? ` (${flags})` : ""}${crosses ? ", crosses the book (fills as taker)" : ""}`,
    notes: req.takeProfit || req.stopLoss ? ["Set TP/SL from the position row once the order fills."] : [],
  });
}

async function planTransfer(req: Extract<BuildRequest, { action: "transfer" }>, ctx: PlanContext): Promise<Plan> {
  checkUsd(req.amount, "Amount");
  if (req.fromSubaccount === req.toSubaccount) throw new TradeError("Source and destination are the same.");
  checkSub(req.fromSubaccount);
  checkSub(req.toSubaccount);
  await exchangeSnapshot(ctx.px, ctx.phx);
  const atoms = usdAtoms(req.amount);
  // The client's own builder. `buildTransferCollateralFlow` wants a client with
  // `.addresses`, which `client.ixs` is not: every transfer threw before it was
  // simulated (found by scripts/onchain-phoenix-sim.ts, Dec 8 2026). The flow
  // only adds a ReallocTrader, a no-op for the existing subaccounts the app
  // moves margin between (a new isolated position is opened by placeIsolated*).
  const ix = await ctx.px.client.ixs.buildTransferCollateral({
    authority: ctx.authority as never,
    traderPdaIndex: 0,
    srcSubaccountIndex: req.fromSubaccount,
    dstSubaccountIndex: req.toSubaccount,
    amount: atoms,
  });
  const amt = (Number(atoms) / 1e6).toFixed(2);
  return plan({
    ixs: [ix as Instruction],
    cuLimit: CU_LIMIT.transfer,
    record: { venue: "phoenix", kind: "transfer", notional: Number(atoms) / 1e6 },
    summary:
      req.toSubaccount === 0
        ? `Move ${amt} USDC from isolated subaccount ${req.fromSubaccount} back to cross`
        : `Move ${amt} USDC from ${req.fromSubaccount === 0 ? "cross" : `subaccount ${req.fromSubaccount}`} into isolated subaccount ${req.toSubaccount}`,
  });
}

async function planCancel(req: Extract<BuildRequest, { action: "cancel" }>, ctx: PlanContext): Promise<Plan> {
  checkSub(req.subaccountIndex);
  const market = await activeMarket(ctx, req.symbol);
  const base = {
    authority: ctx.authority as never,
    symbol: market.symbol as never,
    traderPdaIndex: 0,
    traderSubaccountIndex: req.subaccountIndex,
  };
  if (req.orders === "all") {
    const ix = await ctx.px.client.ixs.buildCancelAll(base);
    return plan({ ixs: [ix as Instruction], cuLimit: CU_LIMIT.cancel, record: { venue: "phoenix", kind: "cancel", market: market.symbol, notional: 0 }, summary: `Cancel every ${market.symbol} order` });
  }
  if (!req.orders.length || req.orders.length > 20) throw new TradeError("Pick between 1 and 20 orders to cancel.");
  for (const o of req.orders) {
    if (!/^\d+$/.test(o.priceInTicks) || !/^\d+$/.test(o.orderSequenceNumber)) throw new TradeError("Bad order reference.");
  }
  const ix = await ctx.px.client.ixs.buildCancelOrdersById({
    ...base,
    orders: req.orders.map((o) => ({ priceInTicks: BigInt(o.priceInTicks), orderSequenceNumber: BigInt(o.orderSequenceNumber) })),
  } as never);
  const n = req.orders.length;
  return plan({ ixs: [ix as Instruction], cuLimit: CU_LIMIT.cancel, record: { venue: "phoenix", kind: "cancel", market: market.symbol, notional: 0 }, summary: `Cancel ${n} ${market.symbol} order${n === 1 ? "" : "s"}` });
}

async function planTpsl(req: Extract<BuildRequest, { action: "tpsl" }>, ctx: PlanContext): Promise<Plan> {
  checkSub(req.subaccountIndex);
  if (!req.takeProfit && !req.stopLoss) throw new TradeError("Set a take-profit or a stop-loss price.");
  const market = await activeMarket(ctx, req.symbol);
  const book = await liveBook(ctx, market.symbol);
  const ref = book.mid ?? book.bids[0]?.[0] ?? book.asks[0]?.[0];
  if (!ref) throw new TradeError(`No ${market.symbol} price right now.`, 503, "no_price");
  checkTriggers(req.positionSide, ref, req.takeProfit, req.stopLoss);
  const ixs = (await ctx.px.client.api.orders().placePositionConditionalOrder({
    authority: ctx.authority,
    traderPdaIndex: 0,
    traderSubaccountIndex: req.subaccountIndex,
    isIsolated: req.subaccountIndex > 0,
    symbol: market.symbol,
    sizePercent: 100,
    ...triggerPair(req.positionSide, req.takeProfit, req.stopLoss),
  } as never)) as unknown as Instruction[];
  ctx.phx.calls++;
  const parts = [req.takeProfit ? `take profit ${fmt(req.takeProfit)}` : null, req.stopLoss ? `stop loss ${fmt(req.stopLoss)}` : null].filter(
    Boolean,
  );
  return plan({
    ixs,
    cuLimit: CU_LIMIT.tpsl,
    writableHint: [market.marketPubkey],
    // Position triggers: no size until one fires, and Flight wraps them too when a builder is live.
    record: {
      venue: "phoenix",
      kind: "tpsl",
      market: market.symbol,
      side: req.positionSide === "long" ? "sell" : "buy",
      price: req.stopLoss ?? req.takeProfit ?? null,
      notional: 0,
      orderType: "trigger",
      builder: ctx.config.builderAuthority,
      builderFeeBps: ctx.config.builderAuthority ? ctx.config.builderFeeBps : 0,
    },
    summary: `Set ${parts.join(" and ")} on your ${market.symbol} ${req.positionSide} (whole position)`,
  });
}

async function planDeposit(req: Extract<BuildRequest, { action: "deposit" }>, ctx: PlanContext): Promise<Plan> {
  checkUsd(req.amount, "Deposit");
  await exchangeSnapshot(ctx.px, ctx.phx);
  const flow = await ctx.px.client.ixs.buildDepositIxs({ authority: ctx.authority as never, amount: usdAtoms(req.amount) });
  return plan({
    ixs: flow.instructions as Instruction[],
    cuLimit: CU_LIMIT.deposit,
    record: { venue: "phoenix", kind: "deposit", notional: Number(usdAtoms(req.amount)) / 1e6 },
    summary: `Deposit ${usd(req.amount)} USDC from your wallet into Phoenix (cross margin)`,
  });
}

async function planWithdraw(req: Extract<BuildRequest, { action: "withdraw" }>, ctx: PlanContext): Promise<Plan> {
  checkUsd(req.amount, "Withdrawal");
  await exchangeSnapshot(ctx.px, ctx.phx);
  const flow = await ctx.px.client.ixs.buildWithdrawIxs({ authority: ctx.authority as never, amount: usdAtoms(req.amount) });
  return plan({
    ixs: flow.instructions as Instruction[],
    cuLimit: CU_LIMIT.withdraw,
    record: { venue: "phoenix", kind: "withdraw", notional: Number(usdAtoms(req.amount)) / 1e6 },
    summary: `Withdraw ${usd(req.amount)} USDC from Phoenix cross margin to your wallet`,
  });
}

interface RawIx {
  programId: string;
  data: number[];
  keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
}

/** Phoenix's JSON instruction shape → @solana/kit Instruction. */
export function fromApiInstruction(ix: RawIx): Instruction {
  return {
    programAddress: address(ix.programId),
    data: new Uint8Array(ix.data),
    accounts: ix.keys.map((k) => ({
      address: address(k.pubkey),
      role: k.isSigner
        ? k.isWritable
          ? AccountRole.WRITABLE_SIGNER
          : AccountRole.READONLY_SIGNER
        : k.isWritable
          ? AccountRole.WRITABLE
          : AccountRole.READONLY,
    })),
  };
}

async function planActivate(_req: Extract<BuildRequest, { action: "activate" }>, ctx: PlanContext): Promise<Plan> {
  const f = ctx.fetchImpl ?? fetch;
  ctx.phx.calls++;
  const res = await f(`${ctx.config.phoenixApiUrl}/v1/exchange/build-register-ixs`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ traderAuthority: ctx.authority, txFeePayer: ctx.authority }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new TradeError(
      `Phoenix would not prepare the account activation: ${body.error ?? body.message ?? `HTTP ${res.status}`}.`,
      res.status === 429 ? 503 : 409,
      "activation_refused",
    );
  }
  const j = (await res.json()) as { instructions: RawIx[]; includeRegisterTrader: boolean };
  if (!Array.isArray(j.instructions) || !j.instructions.length) {
    throw new TradeError("Phoenix returned no activation instructions; the account may already be active.", 409, "already_active");
  }
  return plan({
    ixs: j.instructions.map(fromApiInstruction),
    cuLimit: CU_LIMIT.activate,
    record: { venue: "phoenix", kind: "activate", notional: 0 },
    relay: "phoenix-onboard",
    summary: j.includeRegisterTrader
      ? "Create and activate your Phoenix trading account (Phoenix co-signs as onboarder; you pay ~0.0025 SOL rent)"
      : "Activate your Phoenix trading account (Phoenix co-signs as onboarder)",
  });
}
