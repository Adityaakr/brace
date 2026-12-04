"use client";

/**
 * Browser side of a leg: ask the server to build + simulate, show it, have the
 * trader's wallet sign, relay, confirm. No keys, no SDK: two fetches and one
 * wallet call.
 */
import { humanizeWalletError } from "./errors";
import type { BuildRequest, BuildResult, TxStatus } from "./types";
import { canSignCurrent, signAndSendTransaction, signTransaction } from "@/lib/wallet/store";

export class LegError extends Error {
  constructor(
    message: string,
    readonly stage: "build" | "sign" | "send",
    readonly rejected = false,
  ) {
    super(message);
    this.name = "LegError";
  }
}

async function postJson<T>(url: string, body: unknown, stage: "build" | "send"): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new LegError("You look offline. Check the connection and try again.", stage);
  }
  const j = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new LegError(j.error ?? `Brace server error (${res.status}).`, stage);
  return j;
}

export function buildLeg(req: BuildRequest): Promise<BuildResult> {
  return postJson<BuildResult>("/api/trade/build", req, "build");
}

export function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function toBase58(bytes: Uint8Array): string {
  const digits = [0];
  for (const byte of bytes) {
    let carry = byte;
    for (let i = 0; i < digits.length; i++) {
      carry += digits[i] << 8;
      digits[i] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let out = "";
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) out += "1";
  for (let i = digits.length - 1; i >= 0; i--) out += B58[digits[i]];
  return out;
}

/** Sign the simulated transaction in the connected wallet and relay it. */
export async function signAndRelay(build: BuildResult): Promise<TxStatus> {
  if (!build.simulation.ok) throw new LegError(build.simulation.error ?? "Simulation failed; nothing to sign.", "sign");
  const tx = fromBase64(build.transaction);
  const caps = canSignCurrent();
  if (caps.sign) {
    let signed: Uint8Array;
    try {
      signed = await signTransaction(tx);
    } catch (e) {
      const h = humanizeWalletError(e);
      throw new LegError(h.message, "sign", h.rejected);
    }
    return postJson<TxStatus>(
      "/api/trade/send",
      {
        transaction: toBase64(signed),
        lastValidBlockHeight: build.lastValidBlockHeight,
        ...(build.relay === "phoenix-onboard" ? { relay: "phoenix-onboard" } : {}),
      },
      "send",
    );
  }
  if (caps.signAndSend && build.relay !== "phoenix-onboard") {
    try {
      const sig = await signAndSendTransaction(tx);
      return { state: "sent", signature: toBase58(sig) };
    } catch (e) {
      const h = humanizeWalletError(e);
      throw new LegError(h.message, "sign", h.rejected);
    }
  }
  throw new LegError("Connect a wallet that can sign Solana transactions.", "sign");
}

export function explorerTx(signature: string): string {
  return `https://solscan.io/tx/${signature}`;
}
