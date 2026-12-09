/**
 * Build and simulate one transaction (a terminal action or a Neutralize leg)
 * as an unsigned v0 transaction.
 *
 * Simulation-first: every transaction returned here has already been run
 * through simulateTransaction against the exact bytes the wallet will sign
 * (same blockhash, same compute budget). Nothing is ever signed or sent from
 * the server; the trader's own wallet signs in the browser.
 *
 * Cost per build with warm caches: 1 RPC call (simulate) + 1 Phoenix call
 * (orderbook, orders only). Cold: + blockhash + priority fees + snapshot.
 */
import { parseTransactionError } from "@ellipsis-labs/rise";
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
import { flightEnabled, readTradeConfig, type TradeConfig } from "../config";
import { humanizeSimulationError, trimLogs } from "../errors";
import type { BuildRequest, BuildResult, SimulationResult } from "../types";
import { planFor } from "./actions";
import { TradeError } from "./errors";
import { fingerprint, issueBuildToken, messageOf, resolveInstructions } from "./guard";
import { effectiveTradeConfig } from "./flight";
import { issueTradeTag } from "@/lib/stats/trades";
import { phoenix, type PhoenixMetrics } from "./phoenix";
import { createRpc, type RpcClient, type RpcMetrics } from "./rpc";

export { TradeError };
export { toLotString } from "./actions";

const COMPUTE_BUDGET = address("ComputeBudget111111111111111111111111111111");
const BASE_FEE_LAMPORTS = 5_000;
const MAX_CU = 1_400_000;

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

export interface BuildDeps {
  config: TradeConfig;
  rpc: RpcClient;
  now: () => number;
  fetchImpl?: typeof fetch;
  /** Waits before a retried simulation (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>;
}

let defaultDeps: BuildDeps | null = null;
export function getDefaultDeps(): BuildDeps {
  if (!defaultDeps) {
    const config = readTradeConfig();
    defaultDeps = { config, rpc: createRpc(config.rpcUrl), now: () => performance.now() };
  }
  return defaultDeps;
}

/**
 * Build and simulate one transaction for any terminal action or Neutralize
 * leg. `actions.ts` decides what goes in it; this compiles it with a compute
 * budget and the current priority fee and simulates the exact bytes the
 * wallet will sign.
 */
export async function buildTransaction(req: BuildRequest, deps: BuildDeps = getDefaultDeps()): Promise<BuildResult> {
  const t0 = deps.now();
  const { rpc } = deps;
  // Flight only when the builder is live on chain, at its registered fee (lib/trade/server/flight.ts).
  const config = await effectiveTradeConfig(deps.config, rpc);
  const rpcM: RpcMetrics = { calls: 0 };
  const phxM: PhoenixMetrics = { calls: 0 };

  const authority = parseAddress(req.authority);
  if (!authority) throw new TradeError("That is not a Solana wallet address.");
  const routed = req.action === "order" && flightEnabled(config);
  const p = await planFor(req, { authority, config, px: phoenix(config), phx: phxM, routed, fetchImpl: deps.fetchImpl });
  let cuLimit = p.cuLimit;

  const [{ blockhash, lastValidBlockHeight }, microLamports] = await Promise.all([
    rpc.latestBlockhash(rpcM),
    rpc.priorityFee(p.writableHint, config.priorityFeeMicroLamports, config.maxPriorityFeeMicroLamports, rpcM),
  ]);

  const compile = (units: number) => {
    const all = [...computeBudgetIxs(units, microLamports), ...p.ixs];
    const msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(address(authority), m),
      (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash as never, lastValidBlockHeight }, m),
      (m) => appendTransactionMessageInstructions(all, m),
    );
    let wire: string;
    try {
      wire = getBase64EncodedWireTransaction(compileTransaction(msg));
    } catch (e) {
      throw new TradeError(
        `This transaction does not fit in one Solana packet (${e instanceof Error ? e.message : "too large"}). Split it: place the order first, then set TP/SL.`,
        413,
        "too_large",
      );
    }
    if (Math.ceil((wire.length * 3) / 4) > 1232) {
      throw new TradeError("This transaction is larger than one Solana packet. Place the order first, then set TP/SL.", 413, "too_large");
    }
    return { wire, all };
  };

  let built = compile(cuLimit);
  let simulation = await simulate(rpc, built.wire, built.all, rpcM);
  // A load-balanced RPC can simulate on a node that has not seen the blockhash
  // another node just handed out; the trader would read "expired" for bytes
  // they never signed (1 build in 7 on the public mainnet RPC, Dec 8 2026).
  // The same bytes, once more, a moment later.
  if (simulation.rawError?.includes("BlockhashNotFound")) {
    await (deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))))(600);
    simulation = await simulate(rpc, built.wire, built.all, rpcM);
  }
  // Out of compute (or within 10% of it): raise the limit once and re-simulate.
  if (
    simulation.unitsConsumed !== null &&
    (simulation.unitsConsumed > cuLimit * 0.9 || /compute/i.test(simulation.rawError ?? ""))
  ) {
    cuLimit = Math.min(MAX_CU, Math.ceil(Math.max(simulation.unitsConsumed, cuLimit) * 1.3));
    built = compile(cuLimit);
    simulation = await simulate(rpc, built.wire, built.all, rpcM);
  }

  const priorityLamports = Math.ceil((cuLimit * microLamports) / 1e6);
  // What the relay checks the signed bytes against: this transaction, less what wallets may add (lib/trade/server/guard.ts).
  const buildToken = issueBuildToken(built.wire, p.relay); // wall-clock expiry; deps.now is the build timer
  // The trade-log tag: what this is, bound to the same fingerprint, so a confirmed signature can be logged (lib/stats/trades.ts).
  const record = p.record && simulation.ok ? recordTag(built.wire, authority, req.play ? { ...p.record, play: req.play } : p.record) : null;
  return {
    transaction: built.wire,
    ...(buildToken ? { buildToken } : {}),
    ...(record ? { record } : {}),
    lastValidBlockHeight: lastValidBlockHeight.toString(),
    simulation,
    summary: p.summary,
    fill: p.fill,
    fees: { exchange: p.exchangeFee, builder: p.builderFee, networkLamports: BASE_FEE_LAMPORTS + priorityLamports },
    flight: { routed: p.routed, builder: p.routed ? config.builderAuthority : null, feeBps: p.routed ? config.builderFeeBps : 0 },
    metrics: { buildMs: Math.round(deps.now() - t0), rpcCalls: rpcM.calls, phoenixCalls: phxM.calls },
    ...(p.relay !== "brace" ? { relay: p.relay } : {}),
    ...(p.notes.length ? { notes: p.notes } : {}),
  };
}

/** A record tag for a built transaction, or null when the tag cannot be issued (never fails the build). */
function recordTag(wire: string, authority: string, d: NonNullable<Awaited<ReturnType<typeof planFor>>["record"]>): string | null {
  try {
    const m = messageOf(wire);
    return issueTradeTag(authority, fingerprint(m.keys[0] ?? authority, resolveInstructions(m)), d);
  } catch (err) {
    console.warn("[trade/build] no record tag", err instanceof Error ? err.message : err);
    return null;
  }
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
