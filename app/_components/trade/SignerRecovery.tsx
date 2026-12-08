"use client";

import { useState } from "react";
import { signIn } from "@/lib/auth/store";
import type { SignerErrorCode } from "@/lib/wallet/errors";
import { useWallet } from "@/lib/wallet/store";
import s from "./ticket.module.css";

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/**
 * The next step after a signature failed, next to the ticket's own "Review
 * again": add SOL (with the address to copy), switch or connect a wallet.
 * A decline, an expired transaction or a locked wallet need only the retry,
 * so this renders nothing for them.
 */
export function SignerRecovery({ code }: { code?: SignerErrorCode }) {
  const w = useWallet();
  const [copied, setCopied] = useState(false);
  if (code === "insufficient-sol" && w.address) {
    const address = w.address;
    return (
      <div className={s.recovery} data-testid="signer-recovery" data-code={code}>
        <span className="tiny faint">
          Send about 0.01 SOL to <b className="num">{short(address)}</b> from an exchange or another wallet.
        </span>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            void navigator.clipboard?.writeText(address);
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }}
        >
          <span key={copied ? "c" : "i"} className={copied ? "toast-in" : undefined}>
            {copied ? "Copied" : "Copy address"}
          </span>
        </button>
      </div>
    );
  }
  if (code === "wrong-wallet" || code === "wrong-network" || code === "unsupported" || code === "no-wallet") {
    return (
      <div className={s.recovery} data-testid="signer-recovery" data-code={code}>
        <button type="button" className="btn btn-sm" onClick={() => signIn(code === "no-wallet" ? "all" : "wallets")}>
          {code === "no-wallet" ? "Sign in or connect" : "Switch wallet"}
        </button>
      </div>
    );
  }
  return null;
}
