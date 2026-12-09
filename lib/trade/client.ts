"use client";

/**
 * Browser side of a leg: ask the server to build + simulate, show it, have the
 * trader's wallet sign, relay, confirm. No keys, no SDK: two fetches and one
 * wallet call.
 */
import type { BuildRequest, BuildResult, TxStatus } from "./types";
import { braceNetwork } from "@/lib/wallet/network";
import { signAndSendWithBrace, signerMode, signWithBrace, toSignerError, type SignerErrorCode } from "@/lib/wallet/signer";
import { track } from "@/lib/stats/client";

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

export async function buildLeg(req: BuildRequest): Promise<BuildResult> {
  const props = { action: req.action, ...("symbol" in req ? { market: req.symbol } : {}), ...(req.play ? { play: req.play } : {}) };
  try {
    const build = await postJson<BuildResult>("/api/trade/build", req, "build");
    track(build.simulation.ok ? "order_simulated" : "order_sim_failed", props, req.authority);
    return build;
  } catch (e) {
    track("order_sim_failed", { ...props, stage: "build" }, req.authority);
    throw e;
  }
}

/**
 * Brace's trade log for a wallet that sent the transaction itself: report the
 * signature with the build's record tag; the server verifies it on chain
 * before logging anything (/api/trade/record). Fire and forget.
 */
function reportSent(signature: string, build: BuildResult): void {
  if (!build.record) return;
  void fetch("/api/trade/record", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ signature, record: build.record }),
    keepalive: true,
  }).catch(() => {});
}

/** Funnel events for a relay's answer. */
function trackOutcome(status: TxStatus, action: string, owner?: string | null): TxStatus {
  if (status.state === "confirmed" || status.state === "sent") track("order_confirmed", { action, sig: status.signature, source: status.state }, owner);
  else track("order_failed", { action, code: status.state }, owner);
  return status;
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
    track("order_signed", { action: actionOf(build) }, owner);
    const status = await postJson<TxStatus>(
      "/api/trade/send",
      {
        transaction: toBase64(signed),
        lastValidBlockHeight: build.lastValidBlockHeight,
        ...(build.buildToken ? { build: build.buildToken } : {}),
        ...(build.relay === "phoenix-onboard" ? { relay: "phoenix-onboard" } : {}),
        ...(build.record ? { record: build.record } : {}),
      },
      "send",
    );
    return trackOutcome(status, actionOf(build), owner);
  }
  if (build.relay !== "phoenix-onboard") {
    try {
      const sig = await signAndSendWithBrace(tx, { owner });
      const signature = toBase58(sig);
      reportSent(signature, build);
      return trackOutcome({ state: "sent", signature }, actionOf(build), owner);
    } catch (e) {
      throw signFailure(e);
    }
  }
  throw new LegError("This step needs a wallet that signs for Brace to relay. Use another wallet or sign in with email.", "sign", false, "unsupported");
}

/** The action a build was for, from its summary's first word (the funnel only needs a coarse label). */
function actionOf(build: BuildResult): string {
  return (build.summary.split(" ")[0] ?? "tx").toLowerCase().slice(0, 16);
}

/** Explorer link for a signature on the cluster this deployment signs for. */
export function explorerTx(signature: string): string {
  return braceNetwork().explorerTx(signature);
}
