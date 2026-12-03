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
  signTransactionMessageWithSigners,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import type { RpcClient, RpcMetrics } from "@/lib/trade/server/rpc";
import { sendAndConfirm, type SendOptions } from "@/lib/trade/server/send";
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

export async function simulateThenSend(p: SendPlan): Promise<SendResult> {
  const signers = [p.payer, ...(p.signers ?? [])];
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(p.payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: p.blockhash.blockhash as never, lastValidBlockHeight: p.blockhash.lastValidBlockHeight }, m),
    (m) =>
      appendTransactionMessageInstructions(
        [...computeBudget(p.computeUnits, p.priorityFeeMicroLamports), ...p.instructions.map((ix) => toKitInstruction(ix, signers))],
        m,
      ),
  );
  const signed = await signTransactionMessageWithSigners(message);
  const wire = getBase64EncodedWireTransaction(signed);
  const signature = getSignatureFromTransaction(signed);

  const sim = await p.rpc
    .call<{ value: SimValue }>("simulateTransaction", [wire, { encoding: "base64", sigVerify: true, commitment: "confirmed" }], p.metrics)
    .catch((e: unknown) => ({ value: { err: e instanceof Error ? e.message : String(e), logs: null } as SimValue }));
  const logs = sim.value.logs ?? [];
  if (sim.value.err) return { state: "rejected", reason: describeSimError(sim.value.err, sim.value.logs), logs };
  const units = sim.value.unitsConsumed ?? null;
  if (p.dryRun) return { state: "simulated", signature, unitsConsumed: units, logs };

  const status = await sendAndConfirm(p.rpc, wire, signature, { ...p.send, lastValidBlockHeight: p.blockhash.lastValidBlockHeight }, p.metrics);
  if (status.state === "confirmed") return { state: "confirmed", signature, unitsConsumed: units, logs };
  return {
    state: status.state,
    signature,
    reason: status.state === "failed" ? status.error : "blockhash expired before confirmation",
  };
}
