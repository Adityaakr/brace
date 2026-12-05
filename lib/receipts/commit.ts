/**
 * Solana commitments for frozen quotes. Before each release, the receipts
 * loop hashes the quotes it froze (canonical JSON → SHA-256) and writes the
 * hash to Solana in a memo transaction paid by Brace's commit key. Anyone
 * can then download the committed JSON, hash it, and compare it with the
 * memo of a transaction whose block time is before the release: the quotes
 * cannot have been edited after the print.
 *
 * Idempotent like the rest of the loop: a tick commits the current snapshot
 * once, retries a failed or expired send, and never commits after the
 * release (a late commitment would prove nothing).
 *
 * The canonical form and the hash are shared with the browser's Verify
 * button, so they use WebCrypto only (no node:crypto).
 */
import {
  address,
  appendTransactionMessageInstructions,
  type Blockhash,
  createKeyPairSignerFromBytes,
  createTransactionMessage,
  getBase58Encoder,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  type Instruction,
  type KeyPairSigner,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import { getAddMemoInstruction } from "@solana-program/memo";
import type { RpcClient } from "@/lib/trade/server/rpc";
import { sendAndConfirm } from "@/lib/trade/server/send";

import type { EventSnapshot } from "./model";
import { KEYS, type Store } from "./store";

import { canonicalJson, memoFor, sha256Hex, solscanTx } from "./commit-core";

export { canonicalJson, memoFor, parseMemo, sha256Hex, solscanTx } from "./commit-core";

export const COMMIT_VERSION = 1;
/** A sent commitment younger than this is left to the run that sent it. */
export const IN_FLIGHT_MS = 90_000;

/** Exactly what gets hashed: the quotes and the inputs behind them, nothing run-specific. */
export interface CommittedQuotes {
  v: typeof COMMIT_VERSION;
  kind: "brace-frozen-quotes";
  eventId: string;
  title: string;
  releaseAt: number;
  takenAt: number;
  leadMinutes: number;
  window: EventSnapshot["window"];
  inputs: EventSnapshot["inputs"];
  lines: EventSnapshot["lines"];
  market: EventSnapshot["market"];
}

export type CommitState = "sent" | "confirmed" | "failed" | "expired";

export interface Commitment {
  v: typeof COMMIT_VERSION;
  eventId: string;
  /** The snapshot this commits (its takenAt). */
  takenAt: number;
  releaseAt: number;
  sha256: string;
  memo: string;
  /** Store key of the committed JSON. */
  payloadKey: string;
  lines: number;
  signer: string;
  cluster: Cluster;
  signature: string;
  explorer: string;
  state: CommitState;
  slot: number | null;
  sentAt: number;
  confirmedAt: number | null;
  error: string | null;
  /** Earlier commitments for this event (an earlier snapshot, or a send that did not land). */
  previous: Pick<Commitment, "takenAt" | "sha256" | "signature" | "state">[];
}

export type Cluster = "mainnet" | "devnet" | "testnet";

export interface CommitDeps {
  rpc: RpcClient;
  /** Loaded lazily: the key is parsed only when there is something to commit. */
  signer: () => Promise<KeyPairSigner>;
  cluster: Cluster;
  priorityMicroLamports?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Confirmation budget per send; the next tick retries past it. */
  timeoutMs?: number;
}

export function committedQuotes(s: EventSnapshot): CommittedQuotes {
  return {
    v: COMMIT_VERSION,
    kind: "brace-frozen-quotes",
    eventId: s.eventId,
    title: s.event.title,
    releaseAt: s.event.releaseAt,
    takenAt: s.takenAt,
    leadMinutes: s.leadMinutes,
    window: s.window,
    inputs: s.inputs,
    lines: s.lines,
    market: s.market,
  };
}

export const payloadKey = (eventId: string, sha: string) => `events/${eventId}/committed-${sha.slice(0, 16)}.json`;

const COMPUTE_BUDGET = address("ComputeBudget111111111111111111111111111111");
function priceIx(microLamports: number): Instruction {
  const b = new Uint8Array(9);
  b[0] = 3;
  new DataView(b.buffer).setBigUint64(1, BigInt(microLamports), true);
  return { programAddress: COMPUTE_BUDGET, data: b };
}
function limitIx(units: number): Instruction {
  const b = new Uint8Array(5);
  b[0] = 2;
  new DataView(b.buffer).setUint32(1, units, true);
  return { programAddress: COMPUTE_BUDGET, data: b };
}

/** Build and sign the memo transaction. Returns wire bytes (base64) and its signature. */
export async function buildCommitTx(
  memo: string,
  signer: KeyPairSigner,
  lifetime: { blockhash: string; lastValidBlockHeight: bigint },
  priorityMicroLamports = 0,
): Promise<{ base64: string; signature: string }> {
  const ixs: Instruction[] = [limitIx(30_000)];
  if (priorityMicroLamports > 0) ixs.push(priceIx(priorityMicroLamports));
  ixs.push(getAddMemoInstruction({ memo }));
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(signer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: lifetime.blockhash as Blockhash, lastValidBlockHeight: lifetime.lastValidBlockHeight }, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  const tx = await signTransactionMessageWithSigners(msg);
  return { base64: getBase64EncodedWireTransaction(tx), signature: getSignatureFromTransaction(tx) };
}

export type EnsureResult =
  | { acted: false; reason: "after-release" | "committed" | "in-flight"; commitment: Commitment | null }
  | { acted: true; commitment: Commitment };

/**
 * Commit `snap` unless its commitment is already confirmed (or being sent by
 * another run). Writes the committed JSON before the transaction, and the
 * commitment record before and after the send, so a crash never leaves a
 * signature without its payload.
 */
export async function ensureCommitted(snap: EventSnapshot, store: Store, deps: CommitDeps, now: number): Promise<EnsureResult> {
  const key = KEYS.commitment(snap.eventId);
  const existing = await store.getJSON<Commitment>(key);
  const same = existing && existing.takenAt === snap.takenAt;
  if (same && existing.state === "confirmed") return { acted: false, reason: "committed", commitment: existing };
  if (same && existing.state === "sent") {
    // A send from an earlier run: settle it if it landed, else wait or resend.
    const st = await signatureState(deps.rpc, existing.signature);
    if (st.state === "confirmed") {
      const done: Commitment = { ...existing, state: "confirmed", slot: st.slot, confirmedAt: now, error: null };
      await store.putJSON(key, done);
      return { acted: true, commitment: done };
    }
    if (st.state === "pending" && now - existing.sentAt < IN_FLIGHT_MS) return { acted: false, reason: "in-flight", commitment: existing };
  }
  if (now >= snap.event.releaseAt) return { acted: false, reason: "after-release", commitment: existing };

  const payload = committedQuotes(snap);
  const sha = await sha256Hex(canonicalJson(payload));
  const memo = memoFor(snap.eventId, sha);
  const pKey = payloadKey(snap.eventId, sha);
  await store.putJSON(pKey, payload);

  const signer = await deps.signer();
  const lifetime = await deps.rpc.latestBlockhash();
  const { base64, signature } = await buildCommitTx(memo, signer, lifetime, deps.priorityMicroLamports ?? 0);
  const previous = existing
    ? [...existing.previous, { takenAt: existing.takenAt, sha256: existing.sha256, signature: existing.signature, state: existing.state }].slice(-10)
    : [];
  const sent: Commitment = {
    v: COMMIT_VERSION,
    eventId: snap.eventId,
    takenAt: snap.takenAt,
    releaseAt: snap.event.releaseAt,
    sha256: sha,
    memo,
    payloadKey: pKey,
    lines: snap.lines.length,
    signer: signer.address,
    cluster: deps.cluster,
    signature,
    explorer: solscanTx(signature, deps.cluster),
    state: "sent",
    slot: null,
    sentAt: now,
    confirmedAt: null,
    error: null,
    previous,
  };
  await store.putJSON(key, sent);
  const r = await sendAndConfirm(deps.rpc, base64, signature, {
    lastValidBlockHeight: lifetime.lastValidBlockHeight,
    timeoutMs: deps.timeoutMs ?? 40_000,
    sleep: deps.sleep,
  });
  const done: Commitment =
    r.state === "confirmed"
      ? { ...sent, state: "confirmed", slot: r.slot ?? null, confirmedAt: Date.now() }
      : r.state === "failed"
        ? { ...sent, state: "failed", error: r.error ?? "The commit transaction failed." }
        : { ...sent, state: "expired", error: "The commit transaction expired before it landed; the next run resends it." };
  await store.putJSON(key, done);
  return { acted: true, commitment: done };
}

async function signatureState(rpc: RpcClient, signature: string): Promise<{ state: "confirmed" | "failed" | "pending"; slot: number | null }> {
  try {
    const r = await rpc.call<{ value: ({ slot: number; err: unknown; confirmationStatus: string | null } | null)[] }>(
      "getSignatureStatuses",
      [[signature], { searchTransactionHistory: true }],
      undefined,
      { retries: 1, timeoutMs: 5_000 },
    );
    const st = r.value[0];
    if (st?.err) return { state: "failed", slot: st.slot };
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return { state: "confirmed", slot: st.slot };
    return { state: "pending", slot: null };
  } catch {
    return { state: "pending", slot: null };
  }
}

/**
 * The commit key from env: a Solana CLI keypair file's JSON array of 64
 * numbers, or the same 64 bytes in base58. Never logged.
 */
export function parseCommitSecret(raw: string): Uint8Array {
  const t = raw.trim();
  let bytes: Uint8Array;
  if (t.startsWith("[")) {
    const arr = JSON.parse(t) as unknown;
    if (!Array.isArray(arr) || !arr.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) throw new Error("BRACE_COMMIT_SECRET_KEY: not a byte array");
    bytes = Uint8Array.from(arr as number[]);
  } else {
    try {
      bytes = new Uint8Array(getBase58Encoder().encode(t));
    } catch {
      throw new Error("BRACE_COMMIT_SECRET_KEY: not base58 or a JSON byte array");
    }
  }
  if (bytes.length !== 64) throw new Error(`BRACE_COMMIT_SECRET_KEY: expected 64 bytes, got ${bytes.length}`);
  return bytes;
}

export function clusterOf(env: Record<string, string | undefined>, rpcUrl: string): Cluster {
  const c = env.BRACE_COMMIT_CLUSTER?.trim().toLowerCase();
  if (c === "devnet" || c === "testnet" || c === "mainnet") return c;
  if (/devnet/i.test(rpcUrl)) return "devnet";
  if (/testnet/i.test(rpcUrl)) return "testnet";
  return "mainnet";
}

/** Commit deps from env, or null when no commit key is configured (the loop then skips commitments). */
export function commitDepsFromEnv(rpc: RpcClient, rpcUrl: string, env: Record<string, string | undefined> = process.env): CommitDeps | null {
  const raw = env.BRACE_COMMIT_SECRET_KEY;
  if (!raw?.trim()) return null;
  let signer: Promise<KeyPairSigner> | null = null;
  const micro = Number(env.BRACE_COMMIT_PRIORITY_MICROLAMPORTS ?? 50_000);
  return {
    rpc,
    cluster: clusterOf(env, rpcUrl),
    priorityMicroLamports: Number.isFinite(micro) && micro >= 0 ? Math.min(micro, 5_000_000) : 50_000,
    signer: () => (signer ??= createKeyPairSignerFromBytes(parseCommitSecret(raw))),
  };
}
