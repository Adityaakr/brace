"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { MOBILE_WALLETS, inWalletBrowser, isMobileUA } from "@/lib/wallet/deeplinks";
import { connect, disconnect, useWallet } from "@/lib/wallet/store";
import { humanizeWalletError } from "@/lib/trade/errors";
import { useAdoptBook } from "../shell/SideNav";
import s from "./wallet.module.css";

function short(a: string) {
  return `${a.slice(0, 4)}…${a.slice(-4)}`;
}

/**
 * Connect / account button. Lists Wallet Standard wallets found in this
 * browser; on a phone with none, offers to reopen Brace inside Phantom,
 * Solflare or Backpack. Pasting an address (read-only) keeps working without it.
 */
export function WalletMenu({ compact = false, label = "Connect wallet", primary = !compact }: { compact?: boolean; label?: string; primary?: boolean }) {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const [here, setHere] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const menuId = useId();
  useAdoptBook(w.status === "connected" ? w.address : null);

  useEffect(() => {
    // Read the UA after mount so server and first client render agree.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMobile(isMobileUA(navigator.userAgent) && !inWalletBrowser(navigator.userAgent));
    setHere(window.location.href);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function pick(name: string) {
    setErr(null);
    try {
      await connect(name);
      setOpen(false);
    } catch (e) {
      setErr(humanizeWalletError(e).message);
    }
  }

  if (w.status === "connected" && w.address) {
    return (
      <div className={s.menuWrap} ref={ref}>
        <button
          type="button"
          className={`btn btn-sm ${s.acct}`}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={menuId}
          onClick={() => setOpen((o) => !o)}
        >
          {/* Wallet icons are data: URIs from the wallet itself; next/image adds nothing. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {w.icon ? <img src={w.icon} alt="" width={16} height={16} className={s.icon} /> : null}
          <span className="num">{short(w.address)}</span>
        </button>
        {open ? (
          <div className={s.menu} id={menuId} role="menu">
            <p className="tiny faint">{w.name}</p>
            <Link role="menuitem" className={s.item} href={`/w/${w.address}`} onClick={() => setOpen(false)}>
              My book
            </Link>
            <button
              role="menuitem"
              type="button"
              className={s.item}
              onClick={() => {
                void navigator.clipboard?.writeText(w.address!);
                setOpen(false);
              }}
            >
              Copy address
            </button>
            <button role="menuitem" type="button" className={s.item} onClick={() => void disconnect().then(() => setOpen(false))}>
              Disconnect
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  const ref58 = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <div className={s.menuWrap} ref={ref}>
      <button
        type="button"
        className={`btn${compact ? " btn-sm" : ""}${primary ? " btn-primary" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((o) => !o)}
        disabled={w.status === "connecting"}
      >
        {w.status === "connecting" ? (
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
      {open ? (
        <div className={s.menu} id={menuId} role="menu" aria-label="Choose a wallet">
          {w.wallets.length ? (
            <>
              <p className="tiny faint">Detected in this browser</p>
              {w.wallets.map((x) => (
                <button key={x.name} role="menuitem" type="button" className={s.item} onClick={() => void pick(x.name)}>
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
                <a key={m.id} role="menuitem" className={s.item} href={m.browse(here, ref58)}>
                  {m.name}
                </a>
              ))}
            </>
          ) : (
            <>
              <p className="small">No Solana wallet found in this browser.</p>
              {MOBILE_WALLETS.map((m) => (
                <a key={m.id} role="menuitem" className={s.item} href={m.install} target="_blank" rel="noreferrer">
                  Get {m.name}
                </a>
              ))}
            </>
          )}
          <p className="tiny faint">Brace never holds keys. You sign every transaction in your own wallet.</p>
          {err || w.error ? (
            <p className="tiny" role="alert" data-band-text="danger">
              {err ?? w.error}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
