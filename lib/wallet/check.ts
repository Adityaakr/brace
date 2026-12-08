/**
 * The wallet check: one real transaction that proves a wallet signs for
 * Brace end to end, on the cluster this deployment uses. Brace builds a
 * transaction with a single memo instruction ("Brace wallet check") paid by
 * the wallet itself, simulates it, the trader signs it through the one
 * signer path, and Brace relays it and waits for confirmation. It moves no
 * funds: the only cost is the network fee (5,000 lamports, about 0.000005
 * SOL). Server only.
 */
import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getTransactionDecoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Blockhash,
} from "@solana/kit";
import { getAddMemoInstruction, SUPPORTED_MEMO_PROGRAM_ADDRESSES } from "@solana-program/memo";
import type { RpcClient } from "@/lib/trade/server/rpc";
import { staticAccounts } from "@/lib/trade/server/send";
import { TradeError } from "@/lib/trade/server/errors";
import { humanizeSimulationError } from "@/lib/trade/errors";

/** Every SPL Memo program id (the library builds with the current one; all are deployed on mainnet and devnet). */
const MEMO_PROGRAMS = new Set<string>(SUPPORTED_MEMO_PROGRAM_ADDRESSES);
export const CHECK_PREFIX = "Brace wallet check";
const MAX_TX_BYTES = 1232;

export interface WalletCheckBuild {
  /** base64 wire transaction, unsigned. */
  transaction: string;
  lastValidBlockHeight: string;
  memo: string;
  /** Simulation with signature checks off: fails here when the wallet cannot pay the fee. */
  simulation: { ok: boolean; error: string | null };
  feeLamports: number;
}

/** Build and simulate the check for `owner`. `now` names the memo, so each check is a distinct transaction. */
export async function buildWalletCheck(rpc: RpcClient, owner: string, now: number): Promise<WalletCheckBuild> {
  const payer = address(owner);
  const memo = `${CHECK_PREFIX} ${new Date(now).toISOString()}`;
  const { blockhash, lastValidBlockHeight } = await rpc.latestBlockhash();
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash as Blockhash, lastValidBlockHeight }, m),
    (m) => appendTransactionMessageInstructions([getAddMemoInstruction({ memo })], m),
  );
  const transaction = getBase64EncodedWireTransaction(compileTransaction(msg));
  const sim = await rpc.call<{ value: { err: unknown; logs: string[] | null } }>("simulateTransaction", [
    transaction,
    { encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, commitment: "processed" },
  ]);
  const ok = sim.value.err === null;
  return {
    transaction,
    lastValidBlockHeight: lastValidBlockHeight.toString(),
    memo,
    simulation: { ok, error: ok ? null : humanizeSimulationError({ err: sim.value.err, logs: sim.value.logs }) },
    feeLamports: 5_000,
  };
}

/**
 * Accept a signed check for relay only if it is exactly that: signed by its
 * fee payer, and every instruction is the memo program with a Brace check
 * memo. Returns the signature.
 */
export function inspectSignedCheck(base64: string): { signature: string; payer: string } {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(getBase64Encoder().encode(base64));
  } catch {
    throw new TradeError("The signed transaction is not valid base64.");
  }
  if (bytes.length === 0 || bytes.length > MAX_TX_BYTES) throw new TradeError("The signed transaction has a bad size.");
  let tx: ReturnType<ReturnType<typeof getTransactionDecoder>["decode"]>;
  try {
    tx = getTransactionDecoder().decode(bytes);
  } catch {
    throw new TradeError("The signed transaction could not be decoded.");
  }
  const entries = Object.entries(tx.signatures);
  const [payer, sig] = entries[0] ?? [];
  if (!payer || !sig || sig.every((b) => b === 0)) throw new TradeError("The transaction is not signed.");
  if (entries.length !== 1) throw new TradeError("A wallet check has exactly one signer.", 403, "program_not_allowed");
  const msg = tx.messageBytes as unknown as Uint8Array;
  const accounts = staticAccounts(msg);
  if (!accounts.programIndexes.length || accounts.programIndexes.some((i) => !MEMO_PROGRAMS.has(accounts.keys[i] ?? ""))) {
    throw new TradeError("Brace only relays wallet checks it built.", 403, "program_not_allowed");
  }
  if (!new TextDecoder().decode(msg).includes(CHECK_PREFIX)) throw new TradeError("Brace only relays wallet checks it built.", 403, "program_not_allowed");
  return { signature: getBase58Decoder().decode(sig), payer };
}
