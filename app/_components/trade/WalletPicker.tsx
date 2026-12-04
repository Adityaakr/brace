"use client";

import { useEffect, useState } from "react";
import { humanizeWalletError } from "@/lib/trade/errors";
import { MOBILE_WALLETS, inWalletBrowser, isMobileUA } from "@/lib/wallet/deeplinks";
import { connect, useWallet } from "@/lib/wallet/store";
import s from "./wallet.module.css";

/**
 * The wallets Brace can connect to in this browser (Wallet Standard), as menu
 * items. On a phone with none, links that reopen Brace inside Phantom,
 * Solflare or Backpack; on a desktop with none, where to get one. Shared by
 * the header's wallet menu and every "connect to sign" prompt.
 */
export function WalletPicker({ onConnected, heading = "Detected in this browser" }: { onConnected?: (address: string) => void; heading?: string }) {
  const w = useWallet();
  const [err, setErr] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const [here, setHere] = useState("");

  useEffect(() => {
    // Read the UA after mount so server and first client render agree.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMobile(isMobileUA(navigator.userAgent) && !inWalletBrowser(navigator.userAgent));
    setHere(window.location.href);
  }, []);

  async function pick(name: string) {
    setErr(null);
    try {
      const address = await connect(name);
      if (address) onConnected?.(address);
    } catch (e) {
      setErr(humanizeWalletError(e).message);
    }
  }

  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <>
      {w.wallets.length ? (
        <>
          <p className="tiny faint">{heading}</p>
          {w.wallets.map((x) => (
            <button key={x.name} role="menuitem" type="button" className={s.item} onClick={() => void pick(x.name)} disabled={w.status === "connecting"}>
              {/* Wallet icons are data: URIs from the wallet itself. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={x.icon} alt="" width={20} height={20} className={s.icon} />
              <span>{x.name}</span>
              {!x.canSign && !x.canSignAndSend ? <span className="tiny faint">view only</span> : null}
            </button>
          ))}
        </>
      ) : mobile ? (
        <>
          <p className="tiny faint">Open Brace in your wallet app</p>
          {MOBILE_WALLETS.map((m) => (
            <a key={m.id} role="menuitem" className={s.item} href={m.browse(here, origin)}>
              {m.name}
            </a>
          ))}
        </>
      ) : (
        <>
          <p className="small">{w.ready ? "No Solana wallet found in this browser." : "Looking for wallets…"}</p>
          {w.ready
            ? MOBILE_WALLETS.map((m) => (
                <a key={m.id} role="menuitem" className={s.item} href={m.install} target="_blank" rel="noreferrer">
                  Get {m.name}
                </a>
              ))
            : null}
        </>
      )}
      {w.status === "connecting" ? (
        <p className="tiny faint" role="status">
          Approve the connection in your wallet…
        </p>
      ) : null}
      {err || w.error ? (
        <p className="tiny" role="alert" data-band-text="danger">
          {err ?? w.error}
        </p>
      ) : null}
    </>
  );
}
