/**
 * Build and simulate one Neutralize leg as an unsigned v0 transaction.
 *
 * Simulation-first: every transaction returned here has already been run
 * through simulateTransaction against the exact bytes the wallet will sign
 * (same blockhash, same compute budget). Nothing is ever signed or sent from
 * the server; the trader's own wallet signs in the browser.
 *
 * Cost per build with warm caches: 1 RPC call (simulate) + 1 Phoenix call
 * (orderbook, orders only). Cold: + blockhash + priority fees + snapshot.
 */
import {
  OrderFlags,
  Side,
  buildTransferCollateralFlow,
  parseTransactionError,
} from "@ellipsis-labs/rise";
import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Instruction,
} from "@solana/kit";
import { parseAddress } from "@/lib/phoenix/address";
import { walkBook } from "../book";
import { flightEnabled, readTradeConfig, type TradeConfig } from "../config";
import { humanizeSimulationError, trimLogs } from "../errors";
import type { BuildRequest, BuildResult, FillEstimate, SimulationResult } from "../types";
import { exchangeSnapshot, marketFor, orderbook, phoenix, type PhoenixMetrics } from "./phoenix";
import { createRpc, type RpcClient, type RpcMetrics } from "./rpc";

export class TradeError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code = "bad_request",
  ) {
    super(message);
    this.name = "TradeError";
  }
}

const COMPUTE_BUDGET = address("ComputeBudget111111111111111111111111111111");
/** Compute limits per action, from measured usage × ~1.4 (see docs/PERF.md). */
const CU_LIMIT = { order: 200_000, flightOrder: 260_000, transfer: 120_000 } as const;
const BASE_FEE_LAMPORTS = 5_000;

function u32le(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}
function u64le(n: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
}

export function computeBudgetIxs(units: number, microLamports: number): Instruction[] {
  return [
    { programAddress: COMPUTE_BUDGET, data: new Uint8Array([2, ...u32le(units)]) },
    { programAddress: COMPUTE_BUDGET, data: new Uint8Array([3, ...u64le(BigInt(microLamports))]) },
  ];
}

/** Floor `size` to the market's lot precision and render it for the SDK. */
export function toLotString(size: number, baseLotsDecimals: number): string {
  const scale = 10 ** baseLotsDecimals;
  const lots = Math.floor(size * scale + 1e-9);
  return (lots / scale).toFixed(baseLotsDecimals);
}

export interface BuildDeps {
  config: TradeConfig;
  rpc: RpcClient;
  now: () => number;
}

let defaultDeps: BuildDeps | null = null;
export function getDefaultDeps(): BuildDeps {
  if (!defaultDeps) {
    const config = readTradeConfig();
    defaultDeps = { config, rpc: createRpc(config.rpcUrl), now: () => performance.now() };
  }
  return defaultDeps;
}

export async function buildTransaction(req: BuildRequest, deps: BuildDeps = getDefaultDeps()): Promise<BuildResult> {
  const t0 = deps.now();
  const { config, rpc } = deps;
  const rpcM: RpcMetrics = { calls: 0 };
  const phxM: PhoenixMetrics = { calls: 0 };

  const authority = parseAddress(req.authority);
  if (!authority) throw new TradeError("That is not a Solana wallet address.");
  const px = phoenix(config);

  let ixs: Instruction[];
  let fill: FillEstimate | null = null;
  let summary: string;
  let cuLimit: number;
  let exchangeFee = 0;
  let builderFee = 0;
  let writableHint: string[] = [];
  const routed = req.action === "order" && flightEnabled(config);

  if (req.action === "order") {
    if (!(req.size > 0) || !Number.isFinite(req.size)) throw new TradeError("Order size must be positive.");
    if (!Number.isInteger(req.subaccountIndex) || req.subaccountIndex < 0 || req.subaccountIndex > 255) {
      throw new TradeError("Bad subaccount index.");
    }
    const slippageBps = Math.round(req.slippageBps);
    if (!(slippageBps >= 1 && slippageBps <= config.maxSlippageBps)) {
      throw new TradeError(`Slippage cap must be between 1 and ${config.maxSlippageBps} bps.`);
    }
    const market = await marketFor(px, req.symbol, phxM);
    if (!market) throw new TradeError(`Phoenix has no ${req.symbol} market.`, 404, "unknown_market");
    if (market.marketStatus !== "active") {
      throw new TradeError(`${market.symbol} is ${market.marketStatus} on Phoenix right now.`, 409, "market_inactive");
    }
    const lotStr = toLotString(req.size, market.baseLotsDecimals);
    if (Number(lotStr) <= 0) throw new TradeError("That size rounds to zero lots on this market.");
    const size = Number(lotStr);

    const book = await orderbook(config, market.symbol, phxM).catch((e: unknown) => {
      if (e instanceof Error && /HTTP 429/.test(e.message)) {
        throw new TradeError("Phoenix is rate-limiting requests right now. Try again in a few seconds.", 503, "upstream_busy");
      }
      throw e;
    });
    fill = walkBook(book, req.side, size, slippageBps);
    if (fill.filled <= 0) {
      throw new TradeError(
        "No liquidity inside your slippage cap right now. Raise the cap or try a smaller size.",
        409,
        "no_liquidity",
      );
    }

    const orderPacket = await px.client.orderPackets.buildMarketOrderPacket({
      symbol: market.symbol,
      side: req.side === "buy" ? Side.Bid : Side.Ask,
      baseUnits: lotStr,
      priceLimitUsd: fill.limitPrice.toFixed(8),
      orderFlags: req.reduceOnly ? OrderFlags.ReduceOnly : OrderFlags.None,
    });
    const ix = await px.client.ixs.buildPlaceMarketOrder({
      authority: authority as never,
      symbol: market.symbol as never,
      orderPacket,
      traderPdaIndex: 0,
      traderSubaccountIndex: req.subaccountIndex,
    });
    ixs = [ix as Instruction];
    const notional = size * (Number.isFinite(fill.avgPrice) ? fill.avgPrice : (book.mid ?? 0));
    exchangeFee = notional * market.takerFee;
    builderFee = routed ? (notional * config.builderFeeBps) / 10_000 : 0;
    cuLimit = routed ? CU_LIMIT.flightOrder : CU_LIMIT.order;
    writableHint = [market.marketPubkey];
    const verb = req.side === "buy" ? "Buy" : "Sell";
    summary = `${verb} ${lotStr} ${market.symbol} at market${req.reduceOnly ? " (reduce-only)" : ""}, limit ${fill.limitPrice.toFixed(
      4,
    )} (${slippageBps} bp cap)${routed ? ", routed via Flight" : ""}`;
  } else {
    if (!(req.amount > 0) || !Number.isFinite(req.amount)) throw new TradeError("Amount must be positive.");
    if (req.fromSubaccount === req.toSubaccount) throw new TradeError("Source and destination are the same.");
    for (const i of [req.fromSubaccount, req.toSubaccount]) {
      if (!Number.isInteger(i) || i < 0 || i > 255) throw new TradeError("Bad subaccount index.");
    }
    await exchangeSnapshot(px, phxM);
    const atoms = BigInt(Math.floor(req.amount * 1e6));
    const flow = await buildTransferCollateralFlow(
      {
        authority: authority as never,
        traderPdaIndex: 0,
        srcSubaccountIndex: req.fromSubaccount,
        dstSubaccountIndex: req.toSubaccount,
        amount: atoms,
      },
      px.client.ixs as never,
    );
    ixs = flow.instructions as Instruction[];
    cuLimit = CU_LIMIT.transfer;
    const usd = (Number(atoms) / 1e6).toFixed(2);
    summary =
      req.toSubaccount === 0
        ? `Move ${usd} USDC from isolated subaccount ${req.fromSubaccount} back to cross`
        : `Move ${usd} USDC from ${req.fromSubaccount === 0 ? "cross" : `subaccount ${req.fromSubaccount}`} into isolated subaccount ${req.toSubaccount}`;
  }

  const [{ blockhash, lastValidBlockHeight }, microLamports] = await Promise.all([
    rpc.latestBlockhash(rpcM),
    rpc.priorityFee(writableHint, config.priorityFeeMicroLamports, config.maxPriorityFeeMicroLamports, rpcM),
  ]);

  const compile = (units: number) => {
    const all = [...computeBudgetIxs(units, microLamports), ...ixs];
    const msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(address(authority), m),
      (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash as never, lastValidBlockHeight }, m),
      (m) => appendTransactionMessageInstructions(all, m),
    );
    return { wire: getBase64EncodedWireTransaction(compileTransaction(msg)), all };
  };

  let built = compile(cuLimit);
  let simulation = await simulate(rpc, built.wire, built.all, rpcM);
  // Out of compute (or within 10% of it): raise the limit once and re-simulate.
  if (
    simulation.unitsConsumed !== null &&
    (simulation.unitsConsumed > cuLimit * 0.9 || /compute/i.test(simulation.rawError ?? ""))
  ) {
    cuLimit = Math.min(1_400_000, Math.ceil(Math.max(simulation.unitsConsumed, cuLimit) * 1.3));
    built = compile(cuLimit);
    simulation = await simulate(rpc, built.wire, built.all, rpcM);
  }

  const priorityLamports = Math.ceil((cuLimit * microLamports) / 1e6);
  return {
    transaction: built.wire,
    lastValidBlockHeight: lastValidBlockHeight.toString(),
    simulation,
    summary,
    fill,
    fees: { exchange: exchangeFee, builder: builderFee, networkLamports: BASE_FEE_LAMPORTS + priorityLamports },
    flight: { routed, builder: routed ? config.builderAuthority : null, feeBps: routed ? config.builderFeeBps : 0 },
    metrics: { buildMs: Math.round(deps.now() - t0), rpcCalls: rpcM.calls, phoenixCalls: phxM.calls },
  };
}

interface RpcSimValue {
  err: unknown;
  logs: string[] | null;
  unitsConsumed?: number | null;
}

async function simulate(
  rpc: RpcClient,
  wire: string,
  instructions: Instruction[],
  metrics: RpcMetrics,
): Promise<SimulationResult> {
  const r = await rpc.call<{ value: RpcSimValue }>(
    "simulateTransaction",
    [wire, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, commitment: "confirmed" }],
    metrics,
  );
  const v = r.value;
  const units = v.unitsConsumed ?? null;
  if (v.err === null || v.err === undefined) {
    return { ok: true, unitsConsumed: units, error: null, rawError: null, logs: trimLogs(v.logs) };
  }
  let name: string | null = null;
  let message: string | null = null;
  try {
    const parsed = parseTransactionError({ instructions, error: v.err as never, logs: v.logs ?? undefined });
    name = parsed?.failure?.errorName ?? null;
    message = parsed?.failure?.message ?? null;
  } catch {
    // Decoding is best-effort; the raw error is still returned.
  }
  return {
    ok: false,
    unitsConsumed: units,
    error: humanizeSimulationError({ err: v.err, logs: v.logs, programErrorName: name, programErrorMessage: message }),
    rawError: name ? `${name}: ${JSON.stringify(v.err)}` : JSON.stringify(v.err),
    logs: trimLogs(v.logs),
  };
}
