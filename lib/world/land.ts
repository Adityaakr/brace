/**
 * Landing a World order: check what the wallet signed before it goes to
 * World's Lander, then confirm it on Brace's own RPC (Lander only sends).
 * Server only.
 */
import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from "@solana/kit";
import type { RpcClient, RpcMetrics } from "@/lib/trade/server/rpc";
import type { ConfirmState } from "./types";

const MAX_TX_BYTES = 1232;

export class LandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LandError";
  }
}

/**
 * Decode a wallet-signed World transaction and check the wallet's signature
 * is present. World's Lander adds the last (World's) signature, so exactly
 * one slot may be empty, never the wallet's. Returns the transaction id
 * (its first signature) so the client can confirm it even if Lander's
 * answer is lost.
 */
export function inspectWorldSigned(base64: string, wallet: string | null): { signature: string | null; missing: number } {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(getBase64Encoder().encode(base64));
  } catch {
    throw new LandError("The signed transaction is not valid base64.");
  }
  if (bytes.length === 0 || bytes.length > MAX_TX_BYTES) throw new LandError("The signed transaction has a bad size.");
  let sigs: Record<string, Uint8Array | null>;
  try {
    sigs = getTransactionDecoder().decode(bytes).signatures as Record<string, Uint8Array | null>;
  } catch {
    throw new LandError("The signed transaction could not be decoded.");
  }
  const entries = Object.entries(sigs);
  const isEmpty = (s: Uint8Array | null) => !s || s.every((b) => b === 0);
  const missing = entries.filter(([, s]) => isEmpty(s)).length;
  if (wallet) {
    const mine = entries.find(([k]) => k === wallet);
    if (!mine) throw new LandError("This transaction is not for your wallet.");
    if (isEmpty(mine[1])) throw new LandError("Your wallet did not sign the transaction.");
  }
  if (missing > 1) throw new LandError("The transaction is missing more than World's signature.");
  const first = entries[0]?.[1] ?? null;
  return { signature: first && !isEmpty(first) ? getBase58Decoder().decode(first) : null, missing };
}

export interface ConfirmResult {
  state: ConfirmState;
  slot: number | null;
  error: string | null;
}

/** One confirmation check: the signature's status, and expiry by block height. */
export async function confirmOnce(rpc: RpcClient, signature: string, lastValidBlockHeight: number | null, metrics?: RpcMetrics): Promise<ConfirmResult> {
  const r = await rpc.call<{ value: ({ slot: number; err: unknown; confirmationStatus: string | null } | null)[] }>(
    "getSignatureStatuses",
    [[signature], { searchTransactionHistory: false }],
    metrics,
    { retries: 1, timeoutMs: 5_000 },
  );
  const st = r.value[0];
  if (st?.err) return { state: "failed", slot: st.slot, error: describeErr(st.err) };
  if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return { state: "confirmed", slot: st.slot, error: null };
  if (lastValidBlockHeight !== null) {
    const h = await rpc.call<number>("getBlockHeight", [{ commitment: "confirmed" }], metrics, { retries: 1, timeoutMs: 5_000 });
    if (h > lastValidBlockHeight) return { state: "expired", slot: null, error: "The transaction expired before it landed. Nothing was spent; quote again." };
  }
  return { state: "pending", slot: st?.slot ?? null, error: null };
}

function describeErr(err: unknown): string {
  const s = JSON.stringify(err, (_, v) => (typeof v === "bigint" ? v.toString() : v)) ?? "";
  if (/InsufficientFunds|insufficient/i.test(s)) return "Not enough USDC (or SOL for fees) in the wallet.";
  if (/SlippageToleranceExceeded|0x1771|slippage/i.test(s)) return "World's price moved past your slippage; nothing was bought. Quote again.";
  return `The transaction failed on-chain: ${s.slice(0, 160)}`;
}
