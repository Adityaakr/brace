/**
 * Relay a wallet-signed transaction and wait for confirmation.
 *
 * The browser could send straight to an RPC, but routing through here keeps
 * the RPC key server-side, lets us rebroadcast on a fixed cadence (the usual
 * cure for dropped transactions under load) and bounds the RPC calls an
 * action can cost: at most ~2 per 1.5 s tick for up to 45 s.
 */
import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from "@solana/kit";
import type { RelayStatus } from "../types";
import { humanizeSimulationError } from "../errors";
import { TradeError } from "./build";
import type { RpcClient, RpcMetrics } from "./rpc";

/** Programs a relayed transaction may touch; anything else is refused. */
export const ALLOWED_PROGRAMS = new Set([
  "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih", // Phoenix Eternal (perps)
  "tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82", // Brace Timeout (arm/cancel; programs/timeout)
  "ComputeBudget111111111111111111111111111111",
]);
/** Flight (builder routing) is allowed once configured; checked by prefix-free id. */
export function allowProgram(id: string): void {
  ALLOWED_PROGRAMS.add(id);
}

const MAX_TX_BYTES = 1232;

export interface SendOptions {
  lastValidBlockHeight: bigint;
  pollMs?: number;
  timeoutMs?: number;
  rebroadcastEvery?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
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
    if (!id || !(ALLOWED_PROGRAMS.has(id) || extraPrograms.has(id))) {
      throw new TradeError("Brace only relays Phoenix transactions it built.", 403, "program_not_allowed");
    }
  }
  return { signature: getBase58Decoder().decode(first) };
}

/**
 * Parse the static account keys and each instruction's program index from a
 * legacy or v0 message. Enough to allowlist programs without a full decoder.
 */
export function staticAccounts(msg: Uint8Array): { keys: string[]; programIndexes: number[] } {
  let o = 0;
  const versioned = (msg[0] & 0x80) !== 0;
  if (versioned) o++;
  o += 3; // header
  const readLen = () => {
    let len = 0;
    let shift = 0;
    for (;;) {
      const b = msg[o++];
      len |= (b & 0x7f) << shift;
      if (!(b & 0x80)) break;
      shift += 7;
    }
    return len;
  };
  const nKeys = readLen();
  const dec = getBase58Decoder();
  const keys: string[] = [];
  for (let i = 0; i < nKeys; i++) {
    keys.push(dec.decode(msg.subarray(o, o + 32)));
    o += 32;
  }
  o += 32; // recent blockhash
  const nIx = readLen();
  const programIndexes: number[] = [];
  for (let i = 0; i < nIx; i++) {
    programIndexes.push(msg[o++]);
    const nAcc = readLen();
    o += nAcc;
    const nData = readLen();
    o += nData;
  }
  return { keys, programIndexes };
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

  try {
    await send(1);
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
      await send(0).catch(() => undefined);
    }
  }
  return { state: "expired", signature };
}
