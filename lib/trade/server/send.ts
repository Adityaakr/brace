/**
 * Relay a wallet-signed transaction and wait for confirmation.
 *
 * The browser could send straight to an RPC, but routing through here keeps
 * the RPC key server-side, lets us rebroadcast on a fixed cadence (the usual
 * cure for dropped transactions under load) and bounds the RPC calls an
 * action can cost: at most ~2 per 1.5 s tick for up to 45 s.
 */
import { address, getBase58Decoder, getBase64Encoder, getPublicKeyFromAddress, getTransactionDecoder, verifySignature } from "@solana/kit";
import type { RelayStatus } from "../types";
import { humanizeSimulationError } from "../errors";
import { TradeError } from "./errors";
import type { RpcClient, RpcMetrics } from "./rpc";

/** Programs a relayed transaction may touch; anything else is refused. */
export const ALLOWED_PROGRAMS = new Set([
  "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih", // Phoenix Eternal (perps)
  "tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82", // Brace Timeout (arm/cancel; programs/timeout)
  "ComputeBudget111111111111111111111111111111",
  // Deposit / withdraw: USDC moves through the token + ATA programs and Ember
  // (Phoenix's USDC wrapper). Both flows are built by Brace from the SDK.
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy",
]);
export const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";
/** Lighthouse (lighthouse.voyage): the guard assertions Phantom adds when it signs. They assert state and move no funds. */
export const LIGHTHOUSE_PROGRAM = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";
/**
 * Programs a wallet may add to a transaction when it signs, with what they are
 * in words: compute-budget instructions (a priority fee), Phantom's Lighthouse
 * guard checks, and memos. None of them can take a trader's funds: a priority
 * fee is the signer's own choice, a memo moves nothing, and Lighthouse asserts
 * state (its memory write takes refundable rent from the payer). Brace's own
 * builds never call Lighthouse or Memo (checked on real builds of every
 * action, Dec 8 2026).
 */
export const WALLET_ADDED_PROGRAMS: ReadonlyMap<string, string> = new Map([
  [COMPUTE_BUDGET_PROGRAM, "a priority fee"],
  [LIGHTHOUSE_PROGRAM, "a Lighthouse guard check"],
  ["MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", "a memo"],
  ["Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo", "a memo"],
]);

/** Flight (builder routing) is allowed once configured; checked by prefix-free id. */
export function allowProgram(id: string): void {
  ALLOWED_PROGRAMS.add(id);
}

/**
 * Programs this deployment relays beyond `ALLOWED_PROGRAMS`: Flight when a
 * builder is configured, and the Timeout venue when it is not Phoenix. On
 * devnet that venue is the stub (`programs/stub-venue`), because Phoenix has no
 * devnet: an arm or a revoke carries its permission instructions, and without
 * it the relay refused every devnet arm. Its address is Brace's own program
 * key, so no one else can deploy a program there on any cluster.
 */
export function relayExtraPrograms(o: { flightProgram?: string | null; timeoutVenue: string }): Set<string> {
  const extra = new Set<string>();
  if (o.flightProgram) extra.add(o.flightProgram);
  if (!ALLOWED_PROGRAMS.has(o.timeoutVenue)) extra.add(o.timeoutVenue);
  return extra;
}

const MAX_TX_BYTES = 1232;

export interface SendOptions {
  lastValidBlockHeight: bigint;
  pollMs?: number;
  timeoutMs?: number;
  rebroadcastEvery?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** False when someone else already broadcast it (Phoenix onboarding): only confirm. */
  broadcast?: boolean;
}

/** A program Brace's own builds call (not one a wallet adds). */
export function isBraceProgram(id: string | undefined, extraPrograms: ReadonlySet<string> = new Set()): boolean {
  return !!id && !WALLET_ADDED_PROGRAMS.has(id) && (ALLOWED_PROGRAMS.has(id) || extraPrograms.has(id));
}

/** Decode, size-check and allowlist-check a signed transaction; returns its signature. */
export function inspectSigned(base64: string, extraPrograms: ReadonlySet<string> = new Set()): { signature: string } {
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
  const sigs = Object.values(tx.signatures);
  const first = sigs[0];
  if (!first || first.every((b) => b === 0)) throw new TradeError("The transaction is not signed.");
  const accounts = staticAccounts(tx.messageBytes as unknown as Uint8Array);
  for (const programIndex of accounts.programIndexes) {
    const id = accounts.keys[programIndex];
    if (!id || !(ALLOWED_PROGRAMS.has(id) || extraPrograms.has(id) || WALLET_ADDED_PROGRAMS.has(id))) {
      if (id) console.warn("[trade/send] refused program", id);
      throw new TradeError(
        `Brace relays only the Phoenix, deposit and Timeout transactions it builds, and this one calls another program (${id ? `${id.slice(0, 4)}…${id.slice(-4)}` : "unknown"}), so nothing was sent. If your wallet added it, review again or sign with another wallet.`,
        403,
        "program_not_allowed",
      );
    }
  }
  // Wallet additions ride along with a Brace instruction; on their own (a bare memo or guard) they are not a Brace transaction.
  if (!accounts.programIndexes.some((i) => isBraceProgram(accounts.keys[i], extraPrograms))) {
    throw new TradeError("Brace relays only the Phoenix, deposit and Timeout transactions it builds, and this one has none of their instructions, so nothing was sent.", 403, "program_not_allowed");
  }
  return { signature: getBase58Decoder().decode(first) };
}

/** What a trader reads when the bytes were signed by another wallet. */
export const WRONG_SIGNER =
  "The transaction was signed by a different wallet than the one it was built for. Reconnect the wallet that owns this position and sign again.";

/**
 * Check every signature present against its signer's key. The relay sends with
 * skipPreflight, and a validator silently drops a bad signature, so without
 * this a wallet that signed as the wrong account left the trader waiting 45 s
 * for "expired" (seen on devnet, Dec 8 2026). Empty slots are skipped: a
 * co-signer such as Phoenix's onboarder signs after the trader.
 */
export async function checkSignatures(base64: string): Promise<void> {
  const tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(base64)));
  for (const [signer, sig] of Object.entries(tx.signatures)) {
    if (!sig || sig.every((b) => b === 0)) continue;
    const key = await getPublicKeyFromAddress(address(signer));
    if (!(await verifySignature(key, sig, tx.messageBytes))) throw new TradeError(WRONG_SIGNER, 400, "bad_signature");
  }
}

/** One instruction as compiled: indexes into the message's account list, and its data. */
export interface CompiledIx {
  programIndex: number;
  accountIndexes: number[];
  data: Uint8Array;
}
/** A version 0 address table lookup: the table and the indexes loaded from it. */
export interface CompiledLookup {
  table: string;
  writable: number[];
  readonly: number[];
}
export interface ParsedMessage {
  version: "legacy" | 0;
  keys: string[];
  blockhash: string;
  instructions: CompiledIx[];
  lookups: CompiledLookup[];
}

/**
 * Parse a legacy or v0 message: static account keys, the recent blockhash,
 * each instruction (program index, account indexes, data) and v0 address
 * table lookups. Enough to allowlist programs and to compare a signed
 * transaction with the one Brace built, without a full decoder.
 *
 * The bytes come from anyone who can POST, so every read is bounded: a length
 * prefix is a compact-u16 (at most 3 bytes), every count must fit in the bytes
 * left, the message must end exactly where its last field does, and any other
 * message version is refused (its layout differs, so the indexes read here
 * would be wrong).
 */
export function parseMessage(msg: Uint8Array): ParsedMessage {
  const bad = () => new TradeError("The signed transaction could not be decoded.");
  let o = 0;
  if (msg.length < 4) throw bad();
  let version: "legacy" | 0 = "legacy";
  if (msg[0] & 0x80) {
    if (msg[0] !== 0x80) throw new TradeError("Brace relays legacy and version 0 transactions only.");
    version = 0;
    o++;
  }
  o += 3; // header
  const take = (n: number) => {
    if (n < 0 || o + n > msg.length) throw bad();
    const at = o;
    o += n;
    return at;
  };
  const readLen = () => {
    let len = 0;
    for (let i = 0; i < 3; i++) {
      const b = msg[take(1)];
      len |= (b & 0x7f) << (7 * i);
      if (!(b & 0x80)) {
        // Canonical compact-u16 only, as the runtime requires: no trailing zero byte, nothing past u16.
        if ((i > 0 && b === 0) || len > 0xffff) throw bad();
        return len;
      }
    }
    throw bad();
  };
  const bytes = (n: number) => {
    const at = take(n);
    return msg.subarray(at, at + n);
  };
  const dec = getBase58Decoder();
  const nKeys = readLen();
  if (nKeys * 32 > msg.length - o) throw bad();
  const keys: string[] = [];
  for (let i = 0; i < nKeys; i++) keys.push(dec.decode(bytes(32)));
  const blockhash = dec.decode(bytes(32));
  const nIx = readLen();
  // Each instruction takes at least 3 bytes (program index, two empty lengths).
  if (nIx * 3 > msg.length - o) throw bad();
  const instructions: CompiledIx[] = [];
  for (let i = 0; i < nIx; i++) {
    const programIndex = msg[take(1)];
    const accountIndexes = Array.from(bytes(readLen()));
    const data = bytes(readLen()).slice();
    instructions.push({ programIndex, accountIndexes, data });
  }
  const lookups: CompiledLookup[] = [];
  if (version === 0) {
    const nLookups = readLen();
    // Each lookup takes at least 34 bytes (a table address and two empty lengths).
    if (nLookups * 34 > msg.length - o) throw bad();
    for (let i = 0; i < nLookups; i++) {
      const table = dec.decode(bytes(32));
      const writable = Array.from(bytes(readLen()));
      const readonly = Array.from(bytes(readLen()));
      lookups.push({ table, writable, readonly });
    }
  }
  if (o !== msg.length) throw bad();
  return { version, keys, blockhash, instructions, lookups };
}

/** The static account keys and each instruction's program index (programs are always static keys). */
export function staticAccounts(msg: Uint8Array): { keys: string[]; programIndexes: number[] } {
  const m = parseMessage(msg);
  return { keys: m.keys, programIndexes: m.instructions.map((ix) => ix.programIndex) };
}

interface SigStatus {
  slot: number;
  err: unknown;
  confirmationStatus: "processed" | "confirmed" | "finalized" | null;
}

export async function sendAndConfirm(
  rpc: RpcClient,
  base64: string,
  signature: string,
  opts: SendOptions,
  metrics: RpcMetrics = { calls: 0 },
): Promise<RelayStatus> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? Date.now;
  const pollMs = opts.pollMs ?? 1_500;
  const timeoutMs = opts.timeoutMs ?? 45_000;
  const rebroadcastEvery = opts.rebroadcastEvery ?? 2;
  const start = now();
  // Every call is bounded by what is left of the deadline, and polls are not
  // retried (the next poll is the retry), so a stalled RPC cannot overrun it.
  const left = () => Math.max(500, Math.min(5_000, timeoutMs - (now() - start)));
  const send = (retries?: number) =>
    rpc.call<string>(
      "sendTransaction",
      [base64, { encoding: "base64", skipPreflight: true, maxRetries: 0 }],
      metrics,
      { timeoutMs: left(), retries },
    );

  const broadcast = opts.broadcast !== false;
  try {
    if (broadcast) await send(1);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { state: "failed", signature, error: humanizeSimulationError({ err: msg, logs: [msg] }) };
  }

  for (let tick = 1; now() - start < timeoutMs; tick++) {
    await sleep(pollMs);
    const r = await rpc
      .call<{ value: (SigStatus | null)[] }>("getSignatureStatuses", [[signature]], metrics, { timeoutMs: left(), retries: 0 })
      .catch(() => null);
    const st = r?.value?.[0];
    if (st) {
      if (st.err) {
        return { state: "failed", signature, error: humanizeSimulationError({ err: st.err }) };
      }
      if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") {
        return { state: "confirmed", signature, slot: st.slot };
      }
    }
    if (tick % rebroadcastEvery === 0) {
      const height = await rpc
        .call<number>("getBlockHeight", [{ commitment: "confirmed" }], metrics, { timeoutMs: left(), retries: 0 })
        .catch(() => null);
      if (height !== null && BigInt(height) > opts.lastValidBlockHeight) return { state: "expired", signature };
      if (broadcast) await send(0).catch(() => undefined);
    }
  }
  return { state: "expired", signature };
}

/**
 * Activation goes through Phoenix: the user signs as fee payer and trader
 * authority, Phoenix's onboarder adds its co-signature and broadcasts. Brace
 * then only confirms. The signed bytes are still inspected first so the
 * route cannot be used to relay anything but a Phoenix-only transaction.
 */
export async function sendViaPhoenixOnboarding(
  phoenixApiUrl: string,
  base64: string,
  authority: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const res = await fetchImpl(`${phoenixApiUrl}/v1/exchange/send-register-ixs`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ transaction: base64, traderAuthority: authority, txFeePayer: authority }),
    signal: AbortSignal.timeout(20_000),
  });
  const j = (await res.json().catch(() => ({}))) as { signature?: string; error?: string; message?: string };
  if (!res.ok || !j.signature) {
    throw new TradeError(
      `Phoenix did not accept the activation: ${j.error ?? j.message ?? `HTTP ${res.status}`}. Nothing was charged; try again.`,
      res.status === 429 ? 503 : 409,
      "activation_refused",
    );
  }
  return j.signature;
}
