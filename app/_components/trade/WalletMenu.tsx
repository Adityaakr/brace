"use client";

import { signIn, useAuth } from "@/lib/auth/store";
import { useWallet } from "@/lib/wallet/store";
import s from "./wallet.module.css";

/**
 * "Connect wallet" call to action inside tickets and pages. Opens Brace's
 * connect modal (app/_components/auth/ConnectModal.tsx): email sign-in and
 * every Solana wallet in this browser, or, on a phone without one, a link
 * that reopens Brace inside Phantom, Solflare or Backpack. Shown while no
 * wallet (or the wrong one) is signing; the header's account menu shows the
 * connected account.
 */
export function WalletMenu({ compact = false, label = "Connect wallet", primary = !compact }: { compact?: boolean; label?: string; primary?: boolean; header?: boolean }) {
  const w = useWallet();
  const auth = useAuth();
  const connecting = w.status === "connecting" || Boolean(w.connecting);
  return (
    <button
      type="button"
      className={`btn${compact ? " btn-sm" : ""}${primary ? " btn-primary" : ""}`}
      onClick={() => signIn(w.address || auth.authenticated ? "wallets" : "all")}
      disabled={connecting}
      data-testid="connect-wallet"
    >
      {connecting ? (
        "Connecting…"
      ) : compact ? (
        <>
          <span className={s.long}>{label}</span>
          <span className={s.short}>Connect</span>
        </>
      ) : (
        label
      )}
    </button>
  );
}
