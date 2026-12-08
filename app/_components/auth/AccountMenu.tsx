"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { exportWallet, linkWallet, selectWallet, signIn, signOut, useAuth } from "@/lib/auth/store";
import { Icon } from "../Icon";
import { forgetBook, useSavedBook } from "../shell/SideNav";
import { WalletMenu } from "../trade/WalletMenu";
import s from "./account.module.css";
import { SourceBadge } from "../SourceBadge";

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const usd = (x: number) => x.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });

interface Balances {
  sol: number | null;
  usdc: number | null;
  phoenix: { hasAccount: boolean; equity: number; positions: number } | null;
}

/** SOL, USDC and Phoenix equity for the menu; refetched each time it opens (CDN-cached 10 s). */
function useBalances(address: string | null, open: boolean): Balances | null {
  const [b, setB] = useState<Balances | null>(null);
  useEffect(() => {
    if (!address || !open) return;
    const ac = new AbortController();
    fetch(`/api/v1/balances/${address}`, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: Balances | null) => j && setB(j))
      .catch(() => undefined);
    return () => ac.abort();
  }, [address, open]);
  return b;
}

/**
 * The header's account control. Signed out: "Sign in" (Privy: email, Google,
 * X or a Solana wallet; an embedded Solana wallet is created for users
 * without one). Signed in: the active wallet, and a menu with balances, the
 * other wallets, export, link and sign out. When this deployment has no
 * Privy app id, it falls back to connecting a browser wallet directly.
 */
export function AccountMenu() {
  const auth = useAuth();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const active = auth.wallets.find((w) => w.address === auth.active) ?? null;
  const book = useSavedBook();
  const router = useRouter();
  const bal = useBalances(active?.address ?? book, open);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!auth.configured) return <WalletMenu compact header label="Connect wallet" primary />;

  if (!auth.authenticated) {
    const busy = auth.phase === "loading";
    if (book) {
      // Pages render this saved account as yours; say so here, with sign-in to act on it and a way out.
      return (
        <div className={s.wrap} ref={ref}>
          <button
            type="button"
            className={s.acct}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={menuId}
            onClick={() => setOpen((o) => !o)}
            data-testid="account"
            title="Your account, view only until you sign in"
          >
            <span className={s.avatar} aria-hidden="true" />
            <span className={`num ${s.addr}`}>{short(book)}</span>
            <span className={s.view}>{busy ? "Signing in…" : "View only"}</span>
          </button>
          {open ? (
            <div className={s.menu} id={menuId} role="menu">
              <div className={s.head}>
                <span className={s.avatarLg} aria-hidden="true" />
                <div className={s.who}>
                  <strong className="num">{short(book)}</strong>
                  <span className="tiny faint">View only: sign in to trade, deposit or withdraw</span>
                </div>
              </div>
              <dl className={s.bal}>
                <div>
                  <dt>
                    <SourceBadge source="phoenix" label="Phoenix equity" />
                  </dt>
                  <dd className="num">{bal?.phoenix ? (bal.phoenix.hasAccount ? usd(bal.phoenix.equity) : "No account yet") : "—"}</dd>
                </div>
                <div>
                  <dt>Positions</dt>
                  <dd className="num">{bal?.phoenix ? bal.phoenix.positions : "—"}</dd>
                </div>
              </dl>
              <div className={s.actions}>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => signIn()} disabled={busy} data-testid="sign-in">
                  {busy ? "Signing in…" : "Sign in"}
                </button>
                <Link href="/portfolio" className="btn btn-sm" onClick={() => setOpen(false)}>
                  Portfolio
                </Link>
              </div>
              <div className={s.group}>
                <button
                  role="menuitem"
                  type="button"
                  className={s.item}
                  onClick={() => {
                    setOpen(false);
                    forgetBook();
                    router.refresh();
                  }}
                  data-testid="sign-out"
                >
                  <Icon name="close" size={16} /> Sign out
                </button>
              </div>
            </div>
          ) : null}
        </div>
      );
    }
    return (
      <button type="button" className={`btn btn-sm btn-primary ${s.signIn}`} onClick={() => signIn()} disabled={busy} data-testid="sign-in">
        {busy ? "Signing in…" : "Sign in"}
      </button>
    );
  }

  return (
    <div className={s.wrap} ref={ref}>
      <button
        type="button"
        className={s.acct}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((o) => !o)}
        data-testid="account"
      >
        <span className={s.avatar} aria-hidden="true" />
        <span className={`num ${s.addr}`}>{active ? short(active.address) : auth.user?.label}</span>
        {bal?.phoenix?.hasAccount ? <span className={`num ${s.eq}`}>{usd(bal.phoenix.equity)}</span> : null}
      </button>
      {open ? (
        <div className={s.menu} id={menuId} role="menu">
          <div className={s.head}>
            <span className={s.avatarLg} aria-hidden="true" />
            <div className={s.who}>
              <strong>{auth.user?.label}</strong>
              <span className="tiny faint">{active ? (active.kind === "embedded" ? "Brace wallet · embedded, you hold the key" : `${active.name} · linked`) : "No wallet yet"}</span>
            </div>
          </div>

          {active ? (
            <>
              <button
                type="button"
                className={s.addrRow}
                onClick={() => {
                  void navigator.clipboard?.writeText(active.address);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1400);
                }}
                title="Copy address"
              >
                <span className="num">{short(active.address)}</span>
                <span key={copied ? "copied" : "idle"} className={copied ? "tiny faint toast-in" : "tiny faint"}>
                  {copied ? "Copied" : "Copy"}
                </span>
              </button>
              <dl className={s.bal}>
                <div>
                  <dt>
                    <SourceBadge source="phoenix" label="Phoenix equity" />
                  </dt>
                  <dd className="num">{bal?.phoenix ? (bal.phoenix.hasAccount ? usd(bal.phoenix.equity) : "No account yet") : "—"}</dd>
                </div>
                <div>
                  <dt>USDC in wallet</dt>
                  <dd className="num">{bal?.usdc == null ? "—" : usd(bal.usdc)}</dd>
                </div>
                <div>
                  <dt>SOL in wallet</dt>
                  <dd className="num">{bal?.sol == null ? "—" : bal.sol.toFixed(4)}</dd>
                </div>
              </dl>
              <div className={s.actions}>
                <Link href="/portfolio?action=deposit" className="btn btn-sm btn-primary" onClick={() => setOpen(false)}>
                  Deposit
                </Link>
                <Link href="/portfolio?action=withdraw" className="btn btn-sm" onClick={() => setOpen(false)}>
                  Withdraw
                </Link>
              </div>
            </>
          ) : null}

          {auth.wallets.length > 1 ? (
            <div className={s.group}>
              <p className="tiny faint">Signing wallet</p>
              {auth.wallets.map((w) => (
                <button
                  key={w.address}
                  role="menuitemradio"
                  aria-checked={w.address === auth.active}
                  type="button"
                  className={s.item}
                  onClick={() => selectWallet(w.address)}
                >
                  {/* Wallet icons are data: URIs from the wallet itself. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {w.icon ? <img src={w.icon} alt="" width={16} height={16} /> : <Icon name="wallet" size={16} />}
                  <span>{w.name}</span>
                  <span className="num tiny faint">{short(w.address)}</span>
                </button>
              ))}
            </div>
          ) : null}

          <div className={s.group}>
            <Link role="menuitem" href="/portfolio" className={s.item} onClick={() => setOpen(false)}>
              <Icon name="wallet" size={16} /> Portfolio
            </Link>
            {active?.kind === "embedded" ? (
              <button role="menuitem" type="button" className={s.item} onClick={() => void exportWallet(active.address)}>
                <Icon name="external" size={16} /> Export wallet key
              </button>
            ) : null}
            <button role="menuitem" type="button" className={s.item} onClick={() => linkWallet()}>
              <Icon name="arrow" size={16} /> Link Phantom, Solflare or Backpack
            </button>
            <button
              role="menuitem"
              type="button"
              className={s.item}
              onClick={() => {
                setOpen(false);
                void signOut().then(() => {
                  forgetBook();
                  router.refresh();
                });
              }}
              data-testid="sign-out"
            >
              <Icon name="close" size={16} /> Sign out
            </button>
          </div>
          <p className="tiny faint">
            {active?.kind === "embedded"
              ? "Your embedded wallet's key stays in Privy's secure enclave. Brace never sees it; you approve every transaction."
              : "You approve every transaction in your own wallet. Brace never holds keys."}
          </p>
        </div>
      ) : null}
      {auth.error ? (
        <p className="tiny" role="alert" data-band-text="danger">
          {auth.error}
        </p>
      ) : null}
    </div>
  );
}
