"use client";

import { signIn, useAuth } from "@/lib/auth/store";
import { disconnect, useWallet } from "@/lib/wallet/store";
import { WalletPicker } from "./WalletPicker";
import s from "./wallet.module.css";

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export type SignerState = "ready" | "none" | "other";

/** Can the wallet connected right now sign for `owner`? */
export function useSigner(owner: string | null): { state: SignerState; address: string | null } {
  const w = useWallet();
  const address = w.status === "connected" ? w.address : null;
  if (!owner) return { state: "none", address };
  if (!address) return { state: "none", address };
  return { state: address === owner ? "ready" : "other", address };
}

/**
 * What stands between a reviewed transaction and the owner's signature. Renders
 * nothing when the connected wallet is the account's owner; otherwise says
 * exactly which wallet must sign and offers the way to connect it: Privy
 * sign-in when this deployment has it, the browser's Solana wallets when not.
 * Brace never signs for anyone.
 */
export function SignerGate({ owner, action = "sign" }: { owner: string; action?: string }) {
  const { state, address } = useSigner(owner);
  const auth = useAuth();
  if (state === "ready") return null;
  return (
    <div className={s.gate} role="group" aria-label="Connect the account's wallet">
      {state === "other" && address ? (
        <>
          <p className="small">
            The connected wallet is <b className="num">{short(address)}</b>, but this account belongs to <b className="num">{short(owner)}</b>. Switch to {short(owner)} in your
            wallet to {action}.
          </p>
          <button type="button" className="btn btn-sm" onClick={() => void disconnect()}>
            Disconnect {short(address)}
          </button>
        </>
      ) : auth.configured ? (
        <>
          <p className="small">
            Sign in with the wallet that owns <b className="num">{short(owner)}</b> to {action}. You approve it in your wallet; Brace never holds a key.
          </p>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => signIn()} disabled={auth.phase === "loading"}>
            {auth.phase === "loading" ? "Opening sign-in…" : "Sign in"}
          </button>
        </>
      ) : (
        <>
          <p className="small">
            Connect the wallet that owns <b className="num">{short(owner)}</b> to {action}. You approve it in your wallet; Brace never holds a key.
          </p>
          <div className={s.gateList}>
            <WalletPicker heading="Connect" />
          </div>
        </>
      )}
    </div>
  );
}
