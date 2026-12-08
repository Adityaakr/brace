"use client";

import { signIn, useAuth } from "@/lib/auth/store";
import { useWallet } from "@/lib/wallet/store";

/**
 * "Sign in" anywhere on a page (the header has its own). Opens Brace's
 * connect modal: email (when this deployment has a Privy app id) and every
 * Solana wallet in this browser. Hidden once a wallet is signing.
 */
export function SignInButton({ label = "Sign in to trade", size = "md" }: { label?: string; size?: "sm" | "md" | "lg" }) {
  const auth = useAuth();
  const w = useWallet();
  const cls = `btn btn-primary${size === "sm" ? " btn-sm" : size === "lg" ? " btn-lg" : ""}`;
  if (w.status === "connected") return null;
  return (
    <button type="button" className={cls} onClick={() => signIn()} data-testid="sign-in-cta">
      {auth.configured ? label : "Connect a wallet"}
    </button>
  );
}
