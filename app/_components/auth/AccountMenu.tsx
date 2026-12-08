"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { inPrivyUi } from "@/lib/auth/privy-layer";
import { exportWallet, retryCreateWallet, signIn } from "@/lib/auth/store";
import { refreshBalances } from "@/lib/wallet/balance";
import { runWalletCheck, type CheckStep } from "@/lib/wallet/check-client";
import { disconnectWallet, shortAddress as short, signOutBrace, switchSigner, useBraceAccount, type SignerSource } from "@/lib/wallet/account";
import { MIN_FEE_SOL } from "@/lib/wallet/signer";
import { Icon } from "../Icon";
import { forgetBook, useSavedBook } from "../shell/SideNav";
import { brandFor } from "../../_lib/brands";
import { SourceBadge, SourceLogo } from "../SourceBadge";
import s from "./account.module.css";

const SOLANA = brandFor("solana")!;

const usd = (x: number) => x.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const sol = (x: number) => (x >= 100 ? x.toFixed(1) : x >= 1 ? x.toFixed(3) : x.toFixed(4));

function walletType(w: SignerSource): string {
  return w.kind === "embedded" ? "Brace wallet · Privy embedded" : `${w.name} · browser wallet`;
}

/** The signer's own mark: the wallet's icon, or Brace's avatar for the embedded wallet. */
function SignerMark({ w, large = false, net }: { w: SignerSource | null; large?: boolean; net?: "main" | "test" }) {
  return (
    <span className={large ? s.markLg : s.mark}>
      {w?.kind === "browser" && w.icon ? (
        // Wallet icons are data: URIs from the wallet itself.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={w.icon} alt="" width={large ? 36 : 22} height={large ? 36 : 22} />
      ) : (
        <span className={large ? s.avatarLg : s.avatar} aria-hidden="true" />
      )}
      {net ? (
        <span className={s.netPip} data-net={net} aria-hidden="true">
          <SourceLogo brand={SOLANA} alt="" />
        </span>
      ) : null}
    </span>
  );
}

/**
 * The header's account control, for email and wallet sign-ins alike.
 * Signed out: "Sign in", which opens Brace's connect modal. Signed in: the
 * identity (email or wallet), the signing wallet with its type, the network,
 * its SOL; the menu adds the address (copy, explorer), balances, the wallets
 * to switch between, and disconnect or sign out. A saved account with no
 * wallet connected shows "View only".
 */
type Check = { step: "idle" } | { step: CheckStep } | { step: "done"; explorer: string } | { step: "error"; message: string };

/** "Test signing": one memo transaction, signed and confirmed, to prove the wallet works here. */
function TestSigning({ walletName, networkLabel, test }: { walletName: string; networkLabel: string; test: boolean }) {
  const [c, setC] = useState<Check>({ step: "idle" });
  const busy = c.step === "building" || c.step === "signing" || c.step === "sending";
  const label =
    c.step === "building"
      ? "Preparing a test transaction…"
      : c.step === "signing"
        ? `Approve it in ${walletName}…`
        : c.step === "sending"
          ? `Confirming on ${networkLabel}…`
          : c.step === "done"
            ? "Signed and confirmed"
            : "Test signing";
  return (
    <>
      <button
        role="menuitem"
        type="button"
        className={s.item}
        disabled={busy}
        aria-busy={busy}
        onClick={() => {
          setC({ step: "building" });
          runWalletCheck((step) => setC({ step }))
            .then((r) => setC({ step: "done", explorer: r.explorer }))
            .catch((e: unknown) => setC({ step: "error", message: e instanceof Error ? e.message : String(e) }));
        }}
        title={test ? "Sends a memo transaction to yourself on a test network." : "Sends a memo transaction to yourself; you pay the network fee, about 0.000005 SOL."}
        data-testid="test-signing"
      >
        <Icon name={c.step === "done" ? "check" : "send"} size={16} />
        <span key={c.step} className={`${s.grow}${c.step === "done" ? " toast-in" : ""}`}>
          {label}
        </span>
        {c.step === "done" ? (
          <a className="tiny link" href={c.explorer} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} data-testid="test-signing-tx">
            View
          </a>
        ) : null}
      </button>
      {c.step === "error" ? (
        <p key={c.message} className={`${s.warn} toast-in`} role="alert" data-testid="test-signing-error">
          {c.message}
        </p>
      ) : null}
    </>
  );
}

export function AccountMenu() {
  const acct = useBraceAccount();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // The menu hangs from the chip's right edge, unless that would run it off the screen (on
  // narrow phones the header wraps and the chip sits on the left): then it shifts to stay 8px
  // inside the window. `menuLeft` is its left edge relative to the chip, or null for the default.
  const [menuLeft, setMenuLeft] = useState<number | null>(null);
  const toggle = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!open && r) {
      const width = Math.min(340, window.innerWidth - 24);
      const left = Math.min(Math.max(8, r.right - width), window.innerWidth - 8 - width);
      setMenuLeft(Math.abs(left - (r.right - width)) < 1 ? null : Math.round(left - r.left));
    }
    setOpen((o) => !o);
  };
  const menuStyle = menuLeft === null ? undefined : { left: menuLeft, right: "auto" };
  const menuId = useId();
  const book = useSavedBook();
  const router = useRouter();
  const { signer, identity, network, balances } = acct;

  useEffect(() => {
    if (!open) return;
    if (signer) void refreshBalances(signer.address, { maxAgeMs: 10_000 });
    // Privy's signing confirmation (Test signing) is not "outside": the menu stays open to show the result.
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && !inPrivyUi(e.target) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, signer]);

  const copy = (a: string) => {
    void navigator.clipboard?.writeText(a);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };
  const signOutAll = () => {
    setOpen(false);
    void signOutBrace().then(() => {
      forgetBook();
      router.refresh();
    });
  };

  // Restoring a session or wallet from a previous visit: hold the pill's place.
  if (acct.status === "restoring" && !book) {
    return (
      <span className={`${s.acct} ${s.ghost}`} aria-busy="true" data-testid="account-restoring">
        <span className={s.avatar} aria-hidden="true" />
        <span className={s.addr}>Signing in…</span>
      </span>
    );
  }

  if (!signer && acct.status !== "creating-wallet") {
    if (book) {
      // Pages render this saved account as yours; say so here, with a way to sign for it and a way out.
      const busy = acct.status === "restoring";
      return (
        <div className={s.wrap} ref={ref}>
          <button
            type="button"
            className={s.acct}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={menuId}
            onClick={toggle}
            data-testid="account"
            title="Your account, view only until you sign in"
          >
            <span className={s.avatar} aria-hidden="true" />
            <span className={`num ${s.addr}`}>{short(book)}</span>
            <span className={s.view}>{busy ? "Signing in…" : "View only"}</span>
          </button>
          {open ? (
            <div className={s.menu} id={menuId} role="menu" style={menuStyle}>
              <div className={s.head}>
                <span className={s.avatarLg} aria-hidden="true" />
                <div className={s.who}>
                  <strong className="num">{short(book)}</strong>
                  <span className="tiny faint">View only: sign in or connect its wallet to trade</span>
                </div>
              </div>
              <div className={s.actions}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    setOpen(false);
                    signIn();
                  }}
                  disabled={busy}
                  data-testid="sign-in"
                >
                  {busy ? "Signing in…" : acct.emailEnabled ? "Sign in" : "Connect wallet"}
                </button>
                <Link href="/portfolio" className="btn btn-sm" onClick={() => setOpen(false)}>
                  Portfolio
                </Link>
              </div>
              <div className={s.group}>
                <button role="menuitem" type="button" className={s.item} onClick={() => copy(book)}>
                  <Icon name="copy" size={16} />
                  <span key={copied ? "c" : "i"} className={copied ? "toast-in" : undefined}>
                    {copied ? "Copied" : "Copy address"}
                  </span>
                </button>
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
      <button type="button" className={`btn btn-sm btn-primary ${s.signIn}`} onClick={() => signIn()} data-testid="sign-in">
        {acct.emailEnabled ? "Sign in" : "Connect wallet"}
      </button>
    );
  }

  const solBal = balances?.sol ?? null;
  const lowSol = solBal !== null && solBal < MIN_FEE_SOL * 50;
  const label = identity?.label ?? (signer ? short(signer.address) : "");
  const net = network.test ? "test" : "main";

  return (
    <div className={s.wrap} ref={ref}>
      <button
        type="button"
        className={s.acct}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={toggle}
        data-testid="account"
        title={signer ? `${label} · ${walletType(signer)} · ${network.label}` : label}
      >
        <SignerMark w={signer} net={net} />
        <span className={`${s.addr} ${identity?.kind === "email" ? "" : "num"}`} data-testid="account-identity">
          {label}
        </span>
        <span className={`num ${s.sol}`} data-testid="account-sol">
          {signer ? (solBal === null ? "— SOL" : `${sol(solBal)} SOL`) : "Creating wallet…"}
        </span>
      </button>
      {open ? (
        <div className={s.menu} id={menuId} role="menu" data-testid="account-menu" style={menuStyle}>
          <div className={s.head}>
            <SignerMark w={signer} large />
            <div className={s.who}>
              <strong>{label}</strong>
              <span className="tiny faint" data-testid="account-wallet-type">
                {signer ? walletType(signer) : "Creating your Brace wallet…"}
              </span>
            </div>
            <span className={s.netChip} data-net={net} data-testid="account-network" title={`Transactions are signed for ${network.label}`}>
              <SourceLogo brand={SOLANA} alt="" />
              {network.short}
            </span>
          </div>

          {signer ? (
            <>
              <div className={s.addrRow}>
                <button type="button" className={s.addrCopy} onClick={() => copy(signer.address)} title="Copy address" data-testid="copy-address">
                  <span className="num">{short(signer.address)}</span>
                  <span key={copied ? "copied" : "idle"} className={copied ? "tiny toast-in" : "tiny faint"}>
                    {copied ? "Copied" : "Copy"}
                  </span>
                </button>
                <a className={s.explorer} href={network.explorerAddress(signer.address)} target="_blank" rel="noreferrer" aria-label="Open in explorer">
                  <Icon name="external" size={14} />
                </a>
              </div>
              <dl className={s.bal} aria-busy={acct.balancesLoading && !balances}>
                <div>
                  <dt>SOL in wallet</dt>
                  <dd className="num">{solBal === null ? "—" : sol(solBal)}</dd>
                </div>
                <div>
                  <dt>USDC in wallet</dt>
                  <dd className="num">{balances?.usdc == null ? "—" : usd(balances.usdc)}</dd>
                </div>
                <div>
                  <dt>
                    <SourceBadge source="phoenix" label="Phoenix equity" />
                  </dt>
                  <dd className="num">{balances?.phoenix ? (balances.phoenix.hasAccount ? usd(balances.phoenix.equity) : "No account yet") : "—"}</dd>
                </div>
              </dl>
              {lowSol ? (
                <p className={s.warn} role="note" data-testid="low-sol">
                  {solBal === 0 ? "This wallet has no SOL." : "SOL is low."} Every Solana transaction pays a small fee: send about 0.01 SOL to {short(signer.address)} before trading.
                </p>
              ) : null}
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

          {acct.signers.length > 1 ? (
            <div className={s.group} role="group" aria-label="Signing wallet">
              <p className="tiny faint">Signing wallet</p>
              {acct.signers.map((w) => (
                <button
                  key={w.kind}
                  role="menuitemradio"
                  aria-checked={w.address === signer?.address}
                  type="button"
                  className={s.item}
                  onClick={() => switchSigner(w.kind)}
                  data-testid={`signer-${w.kind}`}
                >
                  <SignerMark w={w} />
                  <span>{w.kind === "embedded" ? "Brace wallet" : w.name}</span>
                  <span className="num tiny faint">{short(w.address)}</span>
                </button>
              ))}
            </div>
          ) : null}

          <div className={s.group}>
            <Link role="menuitem" href="/portfolio" className={s.item} onClick={() => setOpen(false)}>
              <Icon name="wallet" size={16} /> Portfolio
            </Link>
            <button
              role="menuitem"
              type="button"
              className={s.item}
              onClick={() => {
                setOpen(false);
                signIn("wallets");
              }}
              data-testid="switch-wallet"
            >
              <Icon name="arrow" size={16} /> {acct.signers.some((w) => w.kind === "browser") ? "Switch wallet" : "Use Phantom, Solflare or Backpack"}
            </button>
            {signer ? <TestSigning walletName={signer.kind === "embedded" ? "your Brace wallet" : signer.name} networkLabel={network.label} test={network.test} /> : null}
            {signer?.kind === "embedded" ? (
              <button role="menuitem" type="button" className={s.item} onClick={() => void exportWallet(signer.address)}>
                <Icon name="external" size={16} /> Export wallet key
              </button>
            ) : null}
            {identity?.kind === "email" && acct.signers.some((w) => w.kind === "browser") ? (
              <button role="menuitem" type="button" className={s.item} onClick={() => void disconnectWallet()} data-testid="disconnect-wallet">
                <Icon name="close" size={16} /> Disconnect {acct.signers.find((w) => w.kind === "browser")?.name}
              </button>
            ) : null}
            <button role="menuitem" type="button" className={s.item} onClick={signOutAll} data-testid="sign-out">
              <Icon name="close" size={16} /> {identity?.kind === "email" ? "Sign out" : "Disconnect"}
            </button>
          </div>
          {acct.error ? (
            <p className={s.warn} role="alert">
              {acct.error}
            </p>
          ) : null}
          {acct.walletRetry ? (
            <button type="button" role="menuitem" className={s.item} onClick={() => void retryCreateWallet()}>
              <Icon name="retry" size={16} />
              <span>Try creating the wallet again</span>
            </button>
          ) : null}
          <p className="tiny faint">
            {signer?.kind === "embedded"
              ? "Your Brace wallet's key stays in Privy's secure enclave. Brace never sees it; you approve every transaction."
              : "You approve every transaction in your own wallet. Brace never holds keys."}
          </p>
        </div>
      ) : null}
    </div>
  );
}
