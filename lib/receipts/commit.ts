/**
 * Solana commitments for frozen quotes. Before each release, the receipts
 * loop hashes the quotes it froze (canonical JSON → SHA-256) and writes the
 * hash to Solana in a memo transaction paid by Brace's commit key. Anyone
 * can then download the committed JSON, hash it, and compare it with the
 * memo of a transaction whose block time is before the release: the quotes
 * cannot have been edited after the print.
 *
 * Idempotent like the rest of the loop: a tick commits the current snapshot
 * once, under a per-event lease so overlapping runs send one transaction;
 * settles a send an earlier run left in flight (after the release too);
 * retries a failed or expired one; and never starts a send in the last two
 * minutes before the release (a late commitment would prove nothing). A
 * commitment counts only once the chain's block time for it is before the
 * release (landedBeforeRelease).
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

import { canonicalJson, landedBeforeRelease, memoFor, sha256Hex, solscanTx } from "./commit-core";

export { canonicalJson, landedBeforeRelease, memoFor, parseMemo, sha256Hex, solscanTx } from "./commit-core";

export const COMMIT_VERSION = 1;
/** A sent commitment with no block height on record, younger than this, is left to the run that sent it. */
export const IN_FLIGHT_MS = 90_000;
/** No send starts this close to the release, checked on the wall clock right before signing. */
export const SEND_CUTOFF_MS = 120_000;
/** Rebroadcasts stop at least this long before the release. */
const SEND_MARGIN_MS = 60_000;
/** A lease older than this belongs to a run that died (a send takes under a minute). */
export const LEASE_MS = 120_000;
/** Write, wait this long, read back: the store has no compare-and-set. */
const LEASE_SETTLE_MS = 1_500;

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
  /** The send's blockhash expiry: until the chain passes it, a "sent" commitment may still land. */
  lastValidBlockHeight?: number | null;
  /** The block's time on chain (ms), once confirmed: the proof it landed before the release. */
  blockTime?: number | null;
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
  /** Confirmation budget per send (capped to end a minute before the release); the next tick settles past it. */
  timeoutMs?: number;
  /** The wall clock (default Date.now): a tick's own `now` can be minutes old by the time it sends. */
  now?: () => number;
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

const sleeper = (deps: CommitDeps) => deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

/**
 * Run `fn` holding the event's commit lease, or return null when another run
 * holds it. Write-then-verify (each contender writes its own token, waits,
 * and only the token that survives proceeds), as refreshVenueRisk does.
 */
async function withLease<T>(store: Store, eventId: string, deps: CommitDeps, fn: () => Promise<T>): Promise<T | null> {
  const clock = deps.now ?? Date.now;
  const key = KEYS.commitLock(eventId);
  const held = await store.getJSON<{ at: number; token: string }>(key).catch(() => null);
  if (held?.token && clock() - held.at < LEASE_MS) return null;
  const token = `${clock()}-${Math.random().toString(36).slice(2)}`;
  await store.putJSON(key, { at: clock(), token });
  await sleeper(deps)(LEASE_SETTLE_MS);
  const mine = await store.getJSON<{ token?: string }>(key).catch(() => null);
  if (mine?.token !== token) return null;
  try {
    return await fn();
  } finally {
    const still = await store.getJSON<{ token?: string }>(key).catch(() => null);
    if (still?.token === token) await store.putJSON(key, { at: 0, token: "" }).catch(() => {});
  }
}

/** Confirmed, but without the chain's block time it cannot show it landed before the release: worth asking again. */
const needsBlockTime = (k: Commitment) => k.state === "confirmed" && k.blockTime == null && k.slot !== null && !landedBeforeRelease(k);
const unsettled = (k: Commitment | null): k is Commitment => !!k && (k.state === "sent" || k.state === "expired" || needsBlockTime(k));

/**
 * Settle a send an earlier run made: confirmed (with the chain's block time),
 * failed on chain, expired once the chain passes its blockhash height, or
 * still in flight (left alone, and nothing new is sent meanwhile). Call under
 * the lease. Writes the record only when it changes.
 */
async function settle(k: Commitment, store: Store, deps: CommitDeps): Promise<{ commitment: Commitment; changed: boolean; inFlight: boolean }> {
  const clock = deps.now ?? Date.now;
  if (needsBlockTime(k)) {
    const blockTime = await blockTimeOf(deps.rpc, k.slot!);
    if (blockTime === null) return { commitment: k, changed: false, inFlight: false };
    const next = { ...k, blockTime };
    await store.putJSON(KEYS.commitment(k.eventId), next);
    return { commitment: next, changed: true, inFlight: false };
  }
  const st = await signatureState(deps.rpc, k.signature);
  let next: Commitment | null = null;
  if (st.state === "confirmed") {
    next = { ...k, state: "confirmed", slot: st.slot, confirmedAt: clock(), blockTime: st.slot !== null ? await blockTimeOf(deps.rpc, st.slot) : null, error: null };
  } else if (st.state === "failed") {
    next = { ...k, state: "failed", slot: st.slot, error: "The commit transaction failed on chain; the next run resends it." };
  } else if (k.state === "sent") {
    const lv = k.lastValidBlockHeight ?? null;
    const passed = lv !== null ? await heightPassed(deps.rpc, lv) : clock() - k.sentAt >= IN_FLIGHT_MS;
    if (!passed) return { commitment: k, changed: false, inFlight: true };
    next = { ...k, state: "expired", error: "The commit transaction expired before it landed; the next run resends it." };
  }
  if (!next) return { commitment: k, changed: false, inFlight: false };
  await store.putJSON(KEYS.commitment(k.eventId), next);
  return { commitment: next, changed: true, inFlight: false };
}

/**
 * Settle the event's last send without starting a new one: for ticks past
 * the send cutoff, so a memo that lands in the last minutes is recorded with
 * its block time instead of reading "did not land".
 */
export async function settleCommitment(eventId: string, store: Store, deps: CommitDeps): Promise<EnsureResult> {
  const seen = await store.getJSON<Commitment>(KEYS.commitment(eventId));
  if (!unsettled(seen)) return { acted: false, reason: "after-release", commitment: seen };
  const r = await withLease(store, eventId, deps, async (): Promise<EnsureResult> => {
    const k = await store.getJSON<Commitment>(KEYS.commitment(eventId));
    if (!unsettled(k)) return { acted: false, reason: "after-release", commitment: k };
    const s = await settle(k, store, deps);
    return s.changed ? { acted: true, commitment: s.commitment } : { acted: false, reason: s.inFlight ? "in-flight" : "after-release", commitment: s.commitment };
  });
  return r ?? { acted: false, reason: "in-flight", commitment: seen };
}

/**
 * Commit `snap` unless its commitment is already confirmed, a send is in
 * flight, another run holds the lease, or the release is under two minutes
 * away. Writes the committed JSON before the transaction, and the commitment
 * record before and after the send, so a crash never leaves a signature
 * without its payload.
 */
export async function ensureCommitted(snap: EventSnapshot, store: Store, deps: CommitDeps, now: number): Promise<EnsureResult> {
  const key = KEYS.commitment(snap.eventId);
  const clock = deps.now ?? Date.now;
  const releaseAt = snap.event.releaseAt;
  const tooLate = (t: number) => releaseAt - t < SEND_CUTOFF_MS;
  const seen = await store.getJSON<Commitment>(key);
  const mine = (k: Commitment | null): k is Commitment => !!k && k.takenAt === snap.takenAt;
  if (mine(seen) && seen.state === "confirmed" && !needsBlockTime(seen)) return { acted: false, reason: "committed", commitment: seen };
  if (tooLate(now) && !unsettled(seen)) return { acted: false, reason: "after-release", commitment: seen };

  const r = await withLease(store, snap.eventId, deps, async (): Promise<EnsureResult> => {
    // Re-read under the lease: the run that held it may have just finished.
    let existing = await store.getJSON<Commitment>(key);
    let acted = false;
    if (unsettled(existing)) {
      const s = await settle(existing, store, deps);
      existing = s.commitment;
      acted = s.changed;
      if (s.inFlight) return { acted: false, reason: "in-flight", commitment: existing };
    }
    const done = (reason: "after-release" | "committed"): EnsureResult => (acted && existing ? { acted: true, commitment: existing } : { acted: false, reason, commitment: existing });
    if (mine(existing) && existing.state === "confirmed") return done("committed");
    if (tooLate(clock())) return done("after-release");

    const payload = committedQuotes(snap);
    const sha = await sha256Hex(canonicalJson(payload));
    const memo = memoFor(snap.eventId, sha);
    const pKey = payloadKey(snap.eventId, sha);
    await store.putJSON(pKey, payload);

    const signer = await deps.signer();
    const lifetime = await deps.rpc.latestBlockhash();
    // Last look at the wall clock before signing: the snapshot and the RPC calls above take time.
    const t = clock();
    if (tooLate(t)) return done("after-release");
    const { base64, signature } = await buildCommitTx(memo, signer, lifetime, deps.priorityMicroLamports ?? 0);
    const previous = existing
      ? [...existing.previous, { takenAt: existing.takenAt, sha256: existing.sha256, signature: existing.signature, state: existing.state }].slice(-10)
      : [];
    const sent: Commitment = {
      v: COMMIT_VERSION,
      eventId: snap.eventId,
      takenAt: snap.takenAt,
      releaseAt,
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
      sentAt: t,
      confirmedAt: null,
      lastValidBlockHeight: Number(lifetime.lastValidBlockHeight),
      blockTime: null,
      error: null,
      previous,
    };
    await store.putJSON(key, sent);
    // Rebroadcasting stops a minute before the release, whatever the budget.
    const budget = Math.min(deps.timeoutMs ?? 40_000, Math.max(5_000, releaseAt - t - SEND_MARGIN_MS));
    const res = await sendAndConfirm(deps.rpc, base64, signature, {
      lastValidBlockHeight: lifetime.lastValidBlockHeight,
      timeoutMs: budget,
      sleep: deps.sleep,
    });
    let final: Commitment;
    if (res.state === "confirmed") {
      final = { ...sent, state: "confirmed", slot: res.slot ?? null, confirmedAt: clock(), blockTime: res.slot ? await blockTimeOf(deps.rpc, res.slot) : null };
    } else if (res.state === "failed") {
      // "failed" also covers an RPC error on the first send, which the network may have taken anyway: ask the chain.
      const st = await signatureState(deps.rpc, signature);
      if (st.state === "confirmed") {
        final = { ...sent, state: "confirmed", slot: st.slot, confirmedAt: clock(), blockTime: st.slot !== null ? await blockTimeOf(deps.rpc, st.slot) : null };
      } else if (st.state === "failed") {
        final = { ...sent, state: "failed", slot: st.slot, error: res.error ?? "The commit transaction failed." };
      } else {
        // Not on chain (yet): settled by block height like any send in flight.
        final = { ...sent, error: `The send reported an error (${res.error ?? "unknown"}); the next run checks whether it landed.` };
      }
    } else if (await heightPassed(deps.rpc, sent.lastValidBlockHeight!)) {
      final = { ...sent, state: "expired", error: "The commit transaction expired before it landed; the next run resends it." };
    } else {
      // Out of budget, not out of time: it may still land. The next run settles it and sends nothing new meanwhile.
      final = { ...sent, error: "Not confirmed within this run's budget; the next run checks it." };
    }
    await store.putJSON(key, final);
    return { acted: true, commitment: final };
  });
  return r ?? { acted: false, reason: "in-flight", commitment: seen };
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

/** True only when the chain is known to be past `lastValidBlockHeight` (an RPC error reads as "not yet"). */
async function heightPassed(rpc: RpcClient, lastValidBlockHeight: number): Promise<boolean> {
  const h = await rpc.call<number>("getBlockHeight", [{ commitment: "confirmed" }], undefined, { retries: 1, timeoutMs: 5_000 }).catch(() => null);
  return h !== null && h > lastValidBlockHeight;
}

/** The block's time in ms, or null when the RPC does not say. */
async function blockTimeOf(rpc: RpcClient, slot: number): Promise<number | null> {
  const s = await rpc.call<number | null>("getBlockTime", [slot], undefined, { retries: 1, timeoutMs: 5_000 }).catch(() => null);
  return typeof s === "number" && Number.isFinite(s) ? s * 1000 : null;
}

/**
 * The commit key from env: a Solana CLI keypair file's JSON array of 64
 * numbers, or the same 64 bytes in base58. Never logged.
 */
export function parseCommitSecret(raw: string): Uint8Array {
  const t = raw.trim();
  let bytes: Uint8Array;
  if (t.startsWith("[")) {
    let arr: unknown;
    try {
      arr = JSON.parse(t);
    } catch {
      // JSON.parse quotes the text around the error: never let key bytes into a message.
      throw new Error("BRACE_COMMIT_SECRET_KEY: not a valid JSON byte array");
    }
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
    now: Date.now,
  };
}
