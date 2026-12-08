/**
 * Read a commitment back from Solana: the memo, the block time and the fee
 * payer of its transaction, from Brace's RPC (server side; the RPC URL may
 * carry a key). The browser then checks the memo's hash against its own.
 */
import { getBase58Encoder } from "@solana/kit";
import type { RpcClient } from "@/lib/trade/server/rpc";
import { parseMemo } from "./commit-core";

export interface OnChain {
  found: boolean;
  memo: string | null;
  sha256: string | null;
  eventId: string | null;
  slot: number | null;
  /** Unix ms of the block, or null if the RPC does not know it. */
  blockTime: number | null;
  feePayer: string | null;
  error: string | null;
}

/**
 * Memo programs a commitment may use. `buildCommitTx` sends through
 * @solana-program/memo, whose program is `Memo4c2…`; it logs the memo on its
 * own line after `Memo (len N)`, where SPL Memo v2 logs `Memo (len N): "…"`.
 * Until Dec 8 2026 only the v2 format was parsed, so a landed commitment read
 * back as "No Brace memo" (found by scripts/onchain-devnet.ts).
 */
const MEMO_PROGRAMS = new Set([
  "Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH",
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
  "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo",
]);
const MEMO_LOG_INLINE = /^Program log: Memo \(len \d+\): "(.*)"$/;
const MEMO_LOG_HEAD = /^Program log: Memo \(len \d+\)$/;

interface JsonMessage {
  accountKeys: string[];
  instructions?: { programIdIndex: number; data: string }[];
}

/** The memo instruction's own bytes: what the program was given, whatever it logs. */
function memoFromInstructions(message: JsonMessage): string | null {
  for (const ix of message.instructions ?? []) {
    if (!MEMO_PROGRAMS.has(message.accountKeys[ix.programIdIndex] ?? "")) continue;
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(getBase58Encoder().encode(ix.data)));
    } catch {
      // Not UTF-8 or not base58: try the logs.
    }
  }
  return null;
}

function memoFromLogs(logs: readonly string[]): string | null {
  for (let i = 0; i < logs.length; i++) {
    const inline = MEMO_LOG_INLINE.exec(logs[i]);
    if (inline) return inline[1].replace(/\\"/g, '"');
    if (MEMO_LOG_HEAD.test(logs[i]) && logs[i + 1]?.startsWith("Program log: ")) return logs[i + 1].slice("Program log: ".length);
  }
  return null;
}

export async function readOnChain(rpc: RpcClient, signature: string): Promise<OnChain> {
  const empty = { found: false, memo: null, sha256: null, eventId: null, slot: null, blockTime: null, feePayer: null } as const;
  type Tx = { slot: number; blockTime: number | null; meta: { err: unknown; logMessages: string[] | null } | null; transaction: { message: JsonMessage } };
  let tx: Tx | null;
  try {
    tx = await rpc.call<Tx | null>("getTransaction", [signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }], undefined, {
      retries: 1,
      timeoutMs: 6_000,
    });
  } catch (err) {
    return { ...empty, error: `Solana RPC did not answer: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!tx) return { ...empty, error: "Solana does not have this transaction (yet)." };
  if (tx.meta?.err) return { ...empty, found: true, slot: tx.slot, error: "The transaction failed on-chain." };
  const memo = memoFromInstructions(tx.transaction.message) ?? memoFromLogs(tx.meta?.logMessages ?? []);
  const parsed = memo ? parseMemo(memo) : null;
  return {
    found: true,
    memo,
    sha256: parsed?.sha256 ?? null,
    eventId: parsed?.eventId ?? null,
    slot: tx.slot,
    blockTime: tx.blockTime !== null ? tx.blockTime * 1000 : null,
    feePayer: tx.transaction.message.accountKeys[0] ?? null,
    error: memo ? null : "No Brace memo in this transaction.",
  };
}
