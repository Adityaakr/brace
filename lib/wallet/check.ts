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
  getPublicKeyFromAddress,
  getTransactionDecoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  verifySignature,
  type Blockhash,
} from "@solana/kit";
import { getAddMemoInstruction, SUPPORTED_MEMO_PROGRAM_ADDRESSES } from "@solana-program/memo";
import type { RpcClient } from "@/lib/trade/server/rpc";
import { WRONG_SIGNER } from "@/lib/trade/server/send";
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

/** The memo `buildWalletCheck` writes, and nothing else. */
const CHECK_MEMO = /^Brace wallet check \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * Accept a signed check for relay only if it is exactly what
 * `buildWalletCheck` builds, signed by its fee payer: a legacy or v0 message
 * with one signer, two static keys (the payer and a memo program), one memo
 * instruction with no accounts whose text is a Brace check, and no lookup
 * tables. The signature is verified here, so the relay never spends RPC calls
 * on bytes nobody signed. Returns the signature and the payer.
 */
export async function inspectSignedCheck(base64: string): Promise<{ signature: string; payer: string }> {
  const refuse = () => new TradeError("Brace only relays wallet checks it built.", 403, "program_not_allowed");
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
  if (entries.length !== 1) throw refuse();

  // The message, byte by byte. Every length here is one byte: anything larger is not a check.
  const msg = tx.messageBytes as unknown as Uint8Array;
  let o = 0;
  const versioned = msg[0] === 0x80;
  if (versioned) o++;
  else if (msg[0] & 0x80) throw refuse();
  const byte = () => {
    if (o >= msg.length) throw refuse();
    return msg[o++];
  };
  const slice = (n: number) => {
    if (o + n > msg.length) throw refuse();
    const out = msg.subarray(o, o + n);
    o += n;
    return out;
  };
  if (byte() !== 1 || byte() !== 0 || byte() !== 1) throw refuse(); // header: one signer, one read-only program
  if (byte() !== 2) throw refuse();
  const keys = [slice(32), slice(32)].map((k) => getBase58Decoder().decode(k));
  if (keys[0] !== payer || !MEMO_PROGRAMS.has(keys[1])) throw refuse();
  slice(32); // recent blockhash
  if (byte() !== 1) throw refuse(); // one instruction
  if (byte() !== 1 || byte() !== 0) throw refuse(); // the memo program, no accounts
  const len = byte();
  if (len & 0x80) throw refuse();
  const memo = new TextDecoder("utf-8", { fatal: false }).decode(slice(len));
  if (!CHECK_MEMO.test(memo)) throw refuse();
  if (versioned && byte() !== 0) throw refuse(); // no address lookup tables
  if (o !== msg.length) throw refuse();

  const key = await getPublicKeyFromAddress(address(payer));
  if (!(await verifySignature(key, sig, tx.messageBytes))) throw new TradeError(WRONG_SIGNER, 400, "bad_signature");
  return { signature: getBase58Decoder().decode(sig), payer };
}
