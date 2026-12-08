"use client";

/**
 * Browser side of the wallet check (lib/wallet/check.ts): build, sign with
 * the active wallet through the one signer path, relay, confirm.
 */
import { fromBase64, toBase64 } from "@/lib/trade/client";
import type { TxStatus } from "@/lib/trade/types";
import { signerError, toSignerError } from "./errors";
import { braceNetwork } from "./network";
import { signWithBrace } from "./signer";
import { walletSnapshot } from "./store";

export type CheckStep = "building" | "signing" | "sending";

export interface CheckResult {
  signature: string;
  explorer: string;
}

async function post<T>(body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch("/api/wallet/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("You look offline. Check the connection and try again.");
  }
  const j = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(j.error ?? `Brace server error (${res.status}).`);
  return j;
}

/** Send one memo transaction signed by the active wallet; resolves once Solana confirms it. */
export async function runWalletCheck(onStep: (s: CheckStep) => void = () => undefined): Promise<CheckResult> {
  const owner = walletSnapshot().address;
  if (!owner) throw signerError("no-wallet");
  onStep("building");
  const build = await post<{ transaction: string; lastValidBlockHeight: string; simulation: { ok: boolean; error: string | null } }>({ action: "build", owner });
  if (!build.simulation.ok) {
    const err = toSignerError(build.simulation.error ?? "");
    throw err.code === "insufficient-sol" ? err : new Error(build.simulation.error ?? "The check did not simulate. Nothing was sent.");
  }
  onStep("signing");
  const signed = await signWithBrace(fromBase64(build.transaction), { owner });
  onStep("sending");
  const status = await post<TxStatus>({ action: "send", transaction: toBase64(signed), lastValidBlockHeight: build.lastValidBlockHeight });
  if (status.state === "confirmed" || status.state === "sent") return { signature: status.signature, explorer: braceNetwork().explorerTx(status.signature) };
  if (status.state === "expired") throw signerError("expired-blockhash", "The check expired before it landed. Nothing was spent; run it again.");
  throw new Error(status.error);
}
