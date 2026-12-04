"use client";

import { signIn, useAuth } from "@/lib/auth/store";
import { WalletMenu } from "../../_components/trade/WalletMenu";

/**
 * The terminal's sign-in button: Privy (email, Google, X or a wallet, with an
 * embedded Solana wallet created on first sign-in) when this deployment has a
 * Privy app; a browser wallet otherwise, so local development can still trade.
 */
export function SignInCta({ className, label = "Sign in to trade" }: { className?: string; label?: string }) {
  const auth = useAuth();
  if (!auth.configured) return <WalletMenu label="Connect a wallet" primary />;
  if (auth.authenticated) {
    return (
      <button type="button" className={className} disabled>
        Preparing your wallet…
      </button>
    );
  }
  return (
    <button type="button" className={className} onClick={() => signIn()} disabled={auth.phase === "loading"}>
      {auth.phase === "loading" ? "Opening sign-in…" : label}
    </button>
  );
}
