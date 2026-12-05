/**
 * Landing a World order: check what the wallet signed before it goes to
 * World's Lander, then confirm it on Brace's own RPC (Lander only sends).
 * Server only.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { type Address, getBase58Decoder, getBase64Encoder, getPublicKeyFromAddress, getTransactionDecoder, type SignatureBytes, verifySignature } from "@solana/kit";
import { hmacToken } from "@/lib/markets/attest";
import type { RpcClient, RpcMetrics } from "@/lib/trade/server/rpc";
import type { ConfirmState } from "./types";

const MAX_TX_BYTES = 1232;

export class LandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LandError";
  }
}

function decodeTx(base64: string, what: string) {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(getBase64Encoder().encode(base64));
  } catch {
    throw new LandError(`The ${what} transaction is not valid base64.`);
  }
  if (bytes.length === 0 || bytes.length > MAX_TX_BYTES) throw new LandError(`The ${what} transaction has a bad size.`);
  try {
    return getTransactionDecoder().decode(bytes);
  } catch {
    throw new LandError(`The ${what} transaction could not be decoded.`);
  }
}

const msgHash = (messageBytes: Uint8Array) => createHash("sha256").update(messageBytes).digest("base64url");

/** Orders are good for two minutes; World's blockhash lasts about as long. */
export const ORDER_TOKEN_TTL_MS = 120_000;

/**
 * A token binding World's unsigned order to the wallet it was built for:
 * `<expiresAt>.<sha256 of the message>.<hmac>`. /submit relays only a
 * transaction whose message is byte-for-byte the one /order issued, so the
 * route cannot be used to push anything else through World's Lander under
 * Brace's key.
 */
export function orderToken(unsignedBase64: string, wallet: string, now = Date.now()): string {
  const tx = decodeTx(unsignedBase64, "order");
  const body = `${now + ORDER_TOKEN_TTL_MS}.${msgHash(new Uint8Array(tx.messageBytes))}`;
  return `${body}.${hmacToken(`world-order.${wallet}.${body}`)}`;
}

/**
 * Check what the wallet signed before it goes to World's Lander: the order
 * token is Brace's, unexpired and for this wallet; the message is the one
 * Brace issued; the wallet's ed25519 signature over it verifies; and only
 * World's slot is still empty (Lander adds it). Returns the transaction id
 * (its first signature) so the client can confirm it even if Lander's
 * answer is lost.
 */
export async function inspectWorldSigned(base64: string, wallet: string, token: string, now = Date.now()): Promise<{ signature: string | null; missing: number }> {
  const tx = decodeTx(base64, "signed");
  const [exp, hash, mac] = token.split(".");
  if (!exp || !hash || !mac) throw new LandError("This order is not one Brace issued. Quote again.");
  const want = Buffer.from(hmacToken(`world-order.${wallet}.${exp}.${hash}`));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw new LandError("This order is not one Brace issued for this wallet. Quote again.");
  if (!(Number(exp) > now)) throw new LandError("This order expired before it was sent. Nothing was spent; quote again.");
  const messageBytes = new Uint8Array(tx.messageBytes);
  if (msgHash(messageBytes) !== hash) throw new LandError("The signed transaction is not the order World built (your wallet may have changed it). Nothing was sent.");
  const entries = Object.entries(tx.signatures as Record<string, Uint8Array | null>);
  const isEmpty = (s: Uint8Array | null) => !s || s.every((b) => b === 0);
  const missing = entries.filter(([, s]) => isEmpty(s)).length;
  const mine = entries.find(([k]) => k === wallet);
  if (!mine) throw new LandError("This transaction is not for your wallet.");
  if (isEmpty(mine[1])) throw new LandError("Your wallet did not sign the transaction.");
  let valid = false;
  try {
    valid = await verifySignature(await getPublicKeyFromAddress(wallet as Address), mine[1] as SignatureBytes, messageBytes);
  } catch {
    valid = false;
  }
  if (!valid) throw new LandError("Your wallet's signature does not verify.");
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
  // Height before status: a transaction that lands between the two reads is then seen by the status read,
  // never reported expired by a height read taken after it landed.
  // A failed height read means "height unknown": it must never hide the status below.
  const h =
    lastValidBlockHeight !== null
      ? await rpc.call<number>("getBlockHeight", [{ commitment: "confirmed" }], metrics, { retries: 1, timeoutMs: 5_000 }).catch(() => null)
      : null;
  const r = await rpc.call<{ value: ({ slot: number; err: unknown; confirmationStatus: string | null } | null)[] }>(
    "getSignatureStatuses",
    // With history: a buy checked again minutes later ("Check again") must still find a landed transaction.
    [[signature], { searchTransactionHistory: true }],
    metrics,
    { retries: 1, timeoutMs: 5_000 },
  );
  const st = r.value[0];
  if (st?.err) return { state: "failed", slot: st.slot, error: describeErr(st.err) };
  if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return { state: "confirmed", slot: st.slot, error: null };
  // Seen in a block (even only "processed"): it can no longer expire, so only a transaction nobody has seen can.
  if (!st && h !== null && lastValidBlockHeight !== null) {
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
