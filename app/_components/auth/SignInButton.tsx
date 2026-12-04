"use client";

import { signIn, useAuth } from "@/lib/auth/store";
import { WalletMenu } from "../trade/WalletMenu";

/**
 * "Sign in" anywhere on a page (the header has its own). Opens Privy; with no
 * Privy app id on this deployment it falls back to connecting a browser
 * wallet directly, so local development can still sign.
 */
export function SignInButton({ label = "Sign in to trade", size = "md" }: { label?: string; size?: "sm" | "md" | "lg" }) {
  const auth = useAuth();
  const cls = `btn btn-primary${size === "sm" ? " btn-sm" : size === "lg" ? " btn-lg" : ""}`;
  if (!auth.configured) return <WalletMenu label="Connect a wallet" primary />;
  if (auth.authenticated) return null;
  return (
    <button type="button" className={cls} onClick={() => signIn()} disabled={auth.phase === "loading"}>
      {auth.phase === "loading" ? "Opening…" : label}
    </button>
  );
}
