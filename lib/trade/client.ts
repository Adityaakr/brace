"use client";

/**
 * Browser side of a leg: ask the server to build + simulate, show it, have the
 * trader's wallet sign, relay, confirm. No keys, no SDK: two fetches and one
 * wallet call.
 */
import type { BuildRequest, BuildResult, TxStatus } from "./types";
import { braceNetwork } from "@/lib/wallet/network";
import { signAndSendWithBrace, signerMode, signWithBrace, toSignerError, type SignerErrorCode } from "@/lib/wallet/signer";

export class LegError extends Error {
  constructor(
    message: string,
    readonly stage: "build" | "sign" | "send",
    readonly rejected = false,
    /** For a signing failure: what went wrong, so the ticket can offer the right next step. */
    readonly code?: SignerErrorCode,
  ) {
    super(message);
    this.name = "LegError";
  }
}

function signFailure(e: unknown): LegError {
  const err = toSignerError(e);
  return new LegError(err.message, "sign", err.rejected, err.code);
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

/**
 * Sign the simulated transaction with the trader's active wallet (the one
 * signer path, lib/wallet/signer.ts) and relay it. `owner` is the account the
 * leg acts for: signing refuses any other wallet before the wallet is asked.
 */
export async function signAndRelay(build: BuildResult, owner?: string | null): Promise<TxStatus> {
  if (!build.simulation.ok) throw new LegError(build.simulation.error ?? "Simulation failed; nothing to sign.", "sign");
  const tx = fromBase64(build.transaction);
  const mode = signerMode();
  if (mode === "sign" || mode === null) {
    let signed: Uint8Array;
    try {
      signed = await signWithBrace(tx, { owner });
    } catch (e) {
      throw signFailure(e);
    }
    return postJson<TxStatus>(
      "/api/trade/send",
      {
        transaction: toBase64(signed),
        lastValidBlockHeight: build.lastValidBlockHeight,
        ...(build.buildToken ? { build: build.buildToken } : {}),
        ...(build.relay === "phoenix-onboard" ? { relay: "phoenix-onboard" } : {}),
      },
      "send",
    );
  }
  if (build.relay !== "phoenix-onboard") {
    try {
      const sig = await signAndSendWithBrace(tx, { owner });
      return { state: "sent", signature: toBase58(sig) };
    } catch (e) {
      throw signFailure(e);
    }
  }
  throw new LegError("This step needs a wallet that signs for Brace to relay. Use another wallet or sign in with email.", "sign", false, "unsupported");
}

/** Explorer link for a signature on the cluster this deployment signs for. */
export function explorerTx(signature: string): string {
  return braceNetwork().explorerTx(signature);
}
