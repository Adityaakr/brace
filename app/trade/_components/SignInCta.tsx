"use client";

import { signIn, useAuth } from "@/lib/auth/store";
import { useWallet } from "@/lib/wallet/store";

/**
 * The terminal's sign-in button. Opens Brace's connect modal: email (a
 * Privy embedded Solana wallet is created on first sign-in) when this
 * deployment has a Privy app, and Phantom, Solflare or any browser wallet.
 */
export function SignInCta({ className, label = "Sign in to trade" }: { className?: string; label?: string }) {
  const auth = useAuth();
  const w = useWallet();
  if (auth.authenticated && !w.address) {
    return (
      <button type="button" className={className} disabled>
        Preparing your wallet…
      </button>
    );
  }
  return (
    <button type="button" className={className} onClick={() => signIn()}>
      {auth.configured ? label : "Connect a wallet"}
    </button>
  );
}
