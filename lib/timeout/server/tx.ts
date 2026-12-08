/**
 * Sign, simulate, then send: the one transaction path every server-side
 * Timeout sender uses (keeper, smoke test). Simulation runs on the exact
 * signed bytes, so a transaction that would fail never pays a fee.
 */
import {
  address,
  appendTransactionMessageInstructions,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  setTransactionMessageLifetimeUsingDurableNonce,
  signTransactionMessageWithSigners,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import type { RpcClient, RpcMetrics } from "@/lib/trade/server/rpc";
import { sendAndConfirm, type SendOptions } from "@/lib/trade/server/send";
import { base64Decode, base64Encode } from "../bytes";
import { timeoutError } from "../constants";
import type { TxInstruction } from "../instructions";

const COMPUTE_BUDGET = address("ComputeBudget111111111111111111111111111111");

export function toKitInstruction(ix: TxInstruction, signers: readonly KeyPairSigner[] = []): Instruction {
  return {
    programAddress: address(ix.programAddress),
    accounts: ix.accounts.map((a) => {
      const signer = a.role >= 2 ? signers.find((s) => s.address === a.address) : undefined;
      return signer ? { address: address(a.address), role: a.role, signer } : { address: address(a.address), role: a.role };
    }),
    data: ix.data,
  };
}

export function computeBudget(units: number, microLamports: number): Instruction[] {
  const limit = new Uint8Array(5);
  limit[0] = 2;
  new DataView(limit.buffer).setUint32(1, units, true);
  const price = new Uint8Array(9);
  price[0] = 3;
  new DataView(price.buffer).setBigUint64(1, BigInt(microLamports), true);
  return [
    { programAddress: COMPUTE_BUDGET, data: limit },
    { programAddress: COMPUTE_BUDGET, data: price },
  ];
}

/** `{InstructionError:[i,{Custom:n}]}` -> our error copy, else a short string. */
export function describeSimError(err: unknown, logs: readonly string[] | null): string {
  const ie = (err as { InstructionError?: [number, unknown] } | null)?.InstructionError;
  const custom = ie && typeof ie[1] === "object" && ie[1] !== null ? (ie[1] as { Custom?: number }).Custom : undefined;
  if (typeof custom === "number") {
    const ours = timeoutError(custom);
    if (ours) return `${ours.name}: ${ours.message}`;
    return `program error ${custom}`;
  }
  const last = logs?.filter((l) => /failed|error/i.test(l)).at(-1);
  return last ?? (typeof err === "string" ? err : JSON.stringify(err));
}

export interface SendPlan {
  rpc: RpcClient;
  payer: KeyPairSigner;
  /** Extra signers, matched to signer account metas by address. */
  signers?: readonly KeyPairSigner[];
  instructions: readonly TxInstruction[];
  computeUnits: number;
  priorityFeeMicroLamports: number;
  blockhash: { blockhash: string; lastValidBlockHeight: bigint };
  dryRun: boolean;
  send?: Omit<Partial<SendOptions>, "lastValidBlockHeight">;
  metrics?: RpcMetrics;
}

export type SendResult =
  | { state: "simulated"; signature: string; unitsConsumed: number | null; logs: string[] }
  | { state: "confirmed"; signature: string; unitsConsumed: number | null; logs: string[] }
  | { state: "rejected"; reason: string; logs: string[] }
  | { state: "failed" | "expired"; signature: string; reason: string };

interface SimValue {
  err: unknown;
  logs: string[] | null;
  unitsConsumed?: number;
}

export type Lifetime =
  | { blockhash: string; lastValidBlockHeight: bigint }
  | { nonce: string; nonceAccount: string; nonceAuthority: string };

/**
 * Sign a v0 transaction. With a durable-nonce lifetime kit prepends
 * `AdvanceNonceAccount` itself, so pass the instructions without it.
 */
export async function signTransaction(p: {
  payer: KeyPairSigner;
  signers?: readonly KeyPairSigner[];
  instructions: readonly TxInstruction[];
  computeUnits: number;
  priorityFeeMicroLamports: number;
  lifetime: Lifetime;
}): Promise<{ wire: string; signature: string }> {
  const signers = [p.payer, ...(p.signers ?? [])];
  const base = pipe(createTransactionMessage({ version: 0 }), (m) => setTransactionMessageFeePayerSigner(p.payer, m));
  const lt = p.lifetime;
  const timed =
    "nonce" in lt
      ? setTransactionMessageLifetimeUsingDurableNonce(
          { nonce: lt.nonce as never, nonceAccountAddress: address(lt.nonceAccount), nonceAuthorityAddress: address(lt.nonceAuthority) },
          base,
        )
      : setTransactionMessageLifetimeUsingBlockhash({ blockhash: lt.blockhash as never, lastValidBlockHeight: lt.lastValidBlockHeight }, base);
  const message = appendTransactionMessageInstructions(
    [...computeBudget(p.computeUnits, p.priorityFeeMicroLamports), ...p.instructions.map((ix) => toKitInstruction(ix, signers))],
    timed,
  );
  const signed = await signTransactionMessageWithSigners(message);
  return { wire: getBase64EncodedWireTransaction(signed), signature: getSignatureFromTransaction(signed) };
}

/**
 * The same wire transaction with every signature zeroed: it simulates the
 * exact message, but nobody who sees it can land it.
 */
export function unsignedWire(wire: string): string {
  const bytes = base64Decode(wire);
  // Signature count: a compact-u16 (1 to 3 bytes), then 64 bytes each.
  let count = 0;
  let i = 0;
  for (let shift = 0; ; shift += 7) {
    const b = bytes[i++];
    if (b === undefined || shift > 14) throw new Error("not a wire transaction");
    count |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
  }
  if (i + 64 * count > bytes.length) throw new Error("not a wire transaction");
  bytes.fill(0, i, i + 64 * count);
  return base64Encode(bytes);
}

/** Simulate signed bytes; `null` error means it would land. */
export async function simulateWire(
  rpc: RpcClient,
  wire: string,
  metrics?: RpcMetrics,
  opts: { sigVerify?: boolean } = {},
): Promise<{ error: string | null; unitsConsumed: number | null; logs: string[] }> {
  const sim = await rpc
    .call<{ value: SimValue }>("simulateTransaction", [wire, { encoding: "base64", sigVerify: opts.sigVerify ?? true, commitment: "confirmed" }], metrics)
    .catch((e: unknown) => ({ value: { err: e instanceof Error ? e.message : String(e), logs: null } as SimValue }));
  return {
    error: sim.value.err ? describeSimError(sim.value.err, sim.value.logs) : null,
    unitsConsumed: sim.value.unitsConsumed ?? null,
    logs: sim.value.logs ?? [],
  };
}

export async function simulateThenSend(p: SendPlan): Promise<SendResult> {
  const { wire, signature } = await signTransaction({ ...p, lifetime: p.blockhash });
  // A dry run must have no side effect, so the RPC never gets a transaction
  // it could land: simulate the same message with its signatures zeroed.
  const sim = p.dryRun ? await simulateWire(p.rpc, unsignedWire(wire), p.metrics, { sigVerify: false }) : await simulateWire(p.rpc, wire, p.metrics);
  if (sim.error) return { state: "rejected", reason: sim.error, logs: sim.logs };
  if (p.dryRun) return { state: "simulated", signature, unitsConsumed: sim.unitsConsumed, logs: sim.logs };

  const status = await sendAndConfirm(p.rpc, wire, signature, { ...p.send, lastValidBlockHeight: p.blockhash.lastValidBlockHeight }, p.metrics);
  if (status.state === "confirmed") return { state: "confirmed", signature, unitsConsumed: sim.unitsConsumed, logs: sim.logs };
  return {
    state: status.state,
    signature,
    reason: status.state === "failed" ? status.error : "blockhash expired before confirmation",
  };
}
