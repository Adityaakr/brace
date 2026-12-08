"use client";

import { signIn, useAuth } from "@/lib/auth/store";
import { useBraceSigner, type SignerState } from "@/lib/wallet/account";
import s from "./wallet.module.css";

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export type { SignerState };

/** Can the wallet signing right now sign for `owner`? */
export function useSigner(owner: string | null): { state: SignerState; address: string | null } {
  const { state, address } = useBraceSigner(owner);
  if (!owner) return { state: "none", address };
  return { state, address };
}

/**
 * What stands between a reviewed transaction and the owner's signature. Renders
 * nothing when the signing wallet is the account's owner; otherwise says
 * exactly which wallet must sign and opens the connect modal to sign in or
 * switch. Brace never signs for anyone.
 */
export function SignerGate({ owner, action = "sign" }: { owner: string; action?: string }) {
  const { state, address } = useSigner(owner);
  const auth = useAuth();
  if (state === "ready") return null;
  return (
    <div className={s.gate} role="group" aria-label="Connect the account's wallet" data-testid="signer-gate">
      {state === "other" && address ? (
        <>
          <p className="small">
            The signing wallet is <b className="num">{short(address)}</b>, but this account belongs to <b className="num">{short(owner)}</b>. Switch to {short(owner)} to {action}.
          </p>
          <button type="button" className="btn btn-sm" onClick={() => signIn("wallets")}>
            Switch wallet
          </button>
        </>
      ) : (
        <>
          <p className="small">
            {auth.configured ? "Sign in with the wallet that owns" : "Connect the wallet that owns"} <b className="num">{short(owner)}</b> to {action}. You approve it in your wallet;
            Brace never holds a key.
          </p>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => signIn()}>
            {auth.configured ? "Sign in" : "Connect wallet"}
          </button>
        </>
      )}
    </div>
  );
}
