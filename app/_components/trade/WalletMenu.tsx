"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { disconnect, useWallet } from "@/lib/wallet/store";
import { forgetBook, useAdoptBook, useSavedBook } from "../shell/SideNav";
import { WalletPicker } from "./WalletPicker";
import s from "./wallet.module.css";

function short(a: string) {
  return `${a.slice(0, 4)}…${a.slice(-4)}`;
}

/** Close on outside click and Escape. */
function useDismiss(open: boolean, setOpen: (v: boolean) => void) {
  const ref = useRef<HTMLDivElement>(null);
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
  }, [open, setOpen]);
  return ref;
}

/**
 * Connect / account button for deployments without Privy (and the "Connect a
 * wallet" call to action inside pages). Lists Wallet Standard wallets found in
 * this browser; on a phone with none, offers to reopen Brace inside Phantom,
 * Solflare or Backpack.
 *
 * In the header (`header`), it always shows the account the pages render as
 * yours: the connected wallet, or, before the wallet reconnects, the saved
 * account marked "View only", with a way to connect it and to sign out.
 */
export function WalletMenu({ compact = false, label = "Connect wallet", primary = !compact, header = false }: { compact?: boolean; label?: string; primary?: boolean; header?: boolean }) {
  const w = useWallet();
  const book = useSavedBook();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useDismiss(open, setOpen);
  const menuId = useId();
  useAdoptBook(w.status === "connected" ? w.address : null);

  const copy = (a: string) => {
    void navigator.clipboard?.writeText(a);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };
  const signOut = async () => {
    setOpen(false);
    await disconnect();
    forgetBook();
    router.refresh();
  };
  const accountLinks = (
    <>
      <div className={s.menuRow}>
        <Link href="/portfolio?action=deposit" className="btn btn-sm btn-primary" onClick={() => setOpen(false)}>
          Deposit
        </Link>
        <Link href="/portfolio?action=withdraw" className="btn btn-sm" onClick={() => setOpen(false)}>
          Withdraw
        </Link>
      </div>
      <Link role="menuitem" className={s.item} href="/portfolio" onClick={() => setOpen(false)}>
        Portfolio and positions
      </Link>
    </>
  );

  if (w.status === "connected" && w.address) {
    const address = w.address;
    return (
      <div className={s.menuWrap} ref={ref}>
        <button
          type="button"
          className={`btn btn-sm ${s.acct}`}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={menuId}
          onClick={() => setOpen((o) => !o)}
          data-testid="account"
        >
          {/* Wallet icons are data: URIs from the wallet itself; next/image adds nothing. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {w.icon ? <img src={w.icon} alt="" width={16} height={16} className={s.icon} /> : null}
          <span className="num">{short(address)}</span>
        </button>
        {open ? (
          <div className={s.menu} id={menuId} role="menu">
            <p className="tiny faint">{w.name} · connected</p>
            {accountLinks}
            <button role="menuitem" type="button" className={s.item} onClick={() => copy(address)}>
              <span key={copied ? "copied" : "idle"} className={copied ? "toast-in" : undefined}>
                {copied ? "Copied" : "Copy address"}
              </span>
            </button>
            <div className={s.sep} />
            <button role="menuitem" type="button" className={s.item} onClick={() => void signOut()} data-testid="sign-out">
              Sign out
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  if (header && book) {
    // The pages show this account as yours, but no wallet is attached to sign for it yet.
    return (
      <div className={s.menuWrap} ref={ref}>
        <button
          type="button"
          className={`btn btn-sm ${s.acct}`}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={menuId}
          onClick={() => setOpen((o) => !o)}
          disabled={w.status === "connecting"}
          data-testid="account"
          title="Your account, view only until its wallet is connected"
        >
          <span className="num">{w.status === "connecting" ? "Connecting…" : short(book)}</span>
          <span className={s.view}>View only</span>
        </button>
        {open ? (
          <div className={s.menu} id={menuId} role="menu">
            <p className="small">
              <b className="num">{short(book)}</b>
            </p>
            <p className="tiny faint">Showing this account. Connect its wallet to trade, deposit or withdraw; you approve every transaction in the wallet.</p>
            <WalletPicker heading="Connect to sign" onConnected={() => setOpen(false)} />
            <div className={s.sep} />
            {accountLinks}
            <button role="menuitem" type="button" className={s.item} onClick={() => copy(book)}>
              <span key={copied ? "copied" : "idle"} className={copied ? "toast-in" : undefined}>
                {copied ? "Copied" : "Copy address"}
              </span>
            </button>
            <button role="menuitem" type="button" className={s.item} onClick={() => void signOut()} data-testid="sign-out">
              Sign out
            </button>
          </div>
        ) : null}
      </div>
    );
  }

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
          <WalletPicker onConnected={() => setOpen(false)} />
          <p className="tiny faint">Brace never holds keys. You sign every transaction in your own wallet.</p>
        </div>
      ) : null}
    </div>
  );
}
