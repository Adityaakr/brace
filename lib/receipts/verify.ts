/**
 * Read a commitment back from Solana: the memo, the block time and the fee
 * payer of its transaction, from Brace's RPC (server side; the RPC URL may
 * carry a key). The browser then checks the memo's hash against its own.
 */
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

const MEMO_LOG = /^Program log: Memo \(len \d+\): "(.*)"$/;

export async function readOnChain(rpc: RpcClient, signature: string): Promise<OnChain> {
  const empty = { found: false, memo: null, sha256: null, eventId: null, slot: null, blockTime: null, feePayer: null } as const;
  type Tx = { slot: number; blockTime: number | null; meta: { err: unknown; logMessages: string[] | null } | null; transaction: { message: { accountKeys: string[] } } };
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
  const memo =
    (tx.meta?.logMessages ?? [])
      .map((l) => MEMO_LOG.exec(l)?.[1])
      .find((m): m is string => !!m)
      ?.replace(/\\"/g, '"') ?? null;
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
