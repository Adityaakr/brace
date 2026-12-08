"use client";

/**
 * Brace's connect modal, the one way in for every "Sign in" and "Connect
 * wallet" in the app:
 *
 * - **Email** (when this deployment has a Privy app id): a one-time code,
 *   entered here, signs the trader in through Privy; a Solana wallet is
 *   created for them on first sign-in, its key held in Privy's enclave.
 * - **Wallets**: Phantom, Solflare, Backpack and any other Solana wallet in
 *   this browser, connected directly through Wallet Standard. On a phone
 *   without one, each opens Brace inside the wallet's own browser.
 *
 * Every step keeps the same footprint, so nothing below moves while codes
 * send or wallets connect. It closes itself once a signer is ready.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { closeConnect, retryCreateWallet, sendEmailCode, useAuth, verifyEmailCode } from "@/lib/auth/store";
import { braceNetwork } from "@/lib/wallet/network";
import { MOBILE_WALLETS, inWalletBrowser, isMobileUA } from "@/lib/wallet/deeplinks";
import { toSignerError } from "@/lib/wallet/errors";
import { connect, selectSigner, useWallet, walletSnapshot } from "@/lib/wallet/store";
import { Icon } from "../Icon";
import s from "./connect.module.css";

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const RESEND_S = 30;

interface Featured {
  id: "phantom" | "solflare" | "backpack";
  name: string;
  logo: string | null;
  install: string;
}
const FEATURED: Featured[] = [
  { id: "phantom", name: "Phantom", logo: "/brands/phantom.svg", install: "https://phantom.com/download" },
  { id: "solflare", name: "Solflare", logo: "/brands/solflare.svg", install: "https://solflare.com/download" },
  { id: "backpack", name: "Backpack", logo: null, install: "https://backpack.app/download" },
];

type EmailStep = { step: "email" } | { step: "sending" } | { step: "code"; email: string; sentAt: number } | { step: "verifying"; email: string; sentAt: number };

export default function ConnectModal() {
  const auth = useAuth();
  const wallet = useWallet();
  const ref = useRef<HTMLDialogElement>(null);
  const open = auth.modal !== null;
  const view = auth.modal ?? "all";
  const emailOn = auth.configured && view === "all";

  // Close once the signer the trader asked for here is ready: the embedded wallet after email
  // sign-in, or the very browser wallet they picked (not whichever wallet was already signing).
  // A wallet counts once its connect() resolved: a wallet already signing must not read as
  // "You're in" before it answers (or after it declines).
  const [armed, setArmed] = useState<null | { kind: "email" } | { kind: "wallet"; name: string; answered: boolean }>(null);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      setError(null);
      setDone(false);
      setArmed(null);
    } else if (!open && d.open) d.close();
  }, [open]);

  const signerReady =
    wallet.status === "connected" &&
    Boolean(wallet.address) &&
    (armed?.kind === "wallet"
      ? armed.answered && wallet.kind === "browser" && wallet.browser?.name === armed.name
      : armed?.kind === "email"
        ? wallet.kind === "embedded"
        : false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (armed && signerReady) setDone(true);
  }, [armed, signerReady]);
  // Show the success line for a moment, then close.
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => closeConnect(), 1100);
    return () => clearTimeout(t);
  }, [done]);

  const net = braceNetwork();
  const title = done ? "You're in" : view === "wallets" ? (auth.authenticated ? "Sign with a wallet" : "Connect a wallet") : "Sign in to Brace";
  const lede =
    view === "wallets" && auth.authenticated
      ? "Sign Brace transactions with Phantom, Solflare or Backpack instead of your Brace wallet. You can switch back from the account menu."
      : "Trade on Phoenix and World. You approve every transaction yourself; Brace never holds a key.";

  return (
    <dialog
      ref={ref}
      className={`${s.modal} dialog-in`}
      aria-labelledby="connect-title"
      data-testid="connect-modal"
      data-connect=""
      onCancel={(e) => {
        e.preventDefault();
        closeConnect();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeConnect();
      }}
    >
      <div className={s.card}>
        <header className={s.head}>
          <div className={s.mark} aria-hidden="true" />
          <div className={s.titles}>
            <h2 id="connect-title" className={s.title}>
              {title}
            </h2>
            <p className={s.lede}>{done ? "Your wallet is ready to sign." : lede}</p>
          </div>
          <button type="button" className={s.x} onClick={() => closeConnect()} aria-label="Close">
            <Icon name="close" size={18} />
          </button>
        </header>

        {done ? (
          <Success />
        ) : (
          <div className={s.body}>
            {emailOn ? (
              <>
                <EmailSection
                  onStart={() => {
                    setArmed({ kind: "email" });
                    setError(null);
                  }}
                  creating={auth.creatingWallet || (auth.authenticated && !wallet.embedded)}
                  canRetry={auth.authenticated && auth.phase === "ready" && !auth.creatingWallet && auth.wallets.length === 0}
                  authError={auth.error}
                />
                <div className={s.or} role="separator">
                  <span>or connect a wallet</span>
                </div>
              </>
            ) : null}
            <WalletList
              onStart={(name) => {
                setArmed({ kind: "wallet", name, answered: false });
                setError(null);
              }}
              onConnected={(name) => setArmed((a) => (a?.kind === "wallet" && a.name === name ? { ...a, answered: true } : a))}
              onError={(m) => {
                if (m) setArmed(null);
                setError(m);
              }}
            />
            {error ? (
              <p key={error} className={`${s.alert} toast-in`} role="alert" data-testid="connect-error">
                {error}
              </p>
            ) : null}
            {!auth.configured && view === "all" ? <p className={s.note}>Email sign-in is off on this deployment; connect a wallet instead.</p> : null}
          </div>
        )}

        <footer className={s.foot}>
          <span className={s.net} data-test={net.test ? "true" : undefined}>
            <span className={s.netDot} aria-hidden="true" />
            {net.label}
          </span>
          <span>Brace never holds keys</span>
        </footer>
      </div>
    </dialog>
  );
}

function Success() {
  const w = useWallet();
  return (
    <div className={s.success} role="status" data-testid="connect-success">
      <span className={s.check} aria-hidden="true">
        <Icon name="check" size={22} />
      </span>
      <p className={s.successLine}>
        <strong>{w.kind === "embedded" ? "Brace wallet" : w.name}</strong>
        {w.address ? <span className="num"> {short(w.address)}</span> : null}
      </p>
    </div>
  );
}

function EmailSection({
  onStart,
  creating,
  canRetry,
  authError,
}: {
  onStart: () => void;
  creating: boolean;
  canRetry: boolean;
  authError: string | null;
}) {
  const auth = useAuth();
  const [st, setSt] = useState<EmailStep>({ step: "email" });
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const codeRef = useRef<HTMLInputElement>(null);

  const waitingCode = st.step === "code" || st.step === "verifying";
  useEffect(() => {
    if (!waitingCode) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [waitingCode]);
  useEffect(() => {
    if (st.step === "code") codeRef.current?.focus();
  }, [st.step]);

  async function send(to: string) {
    setErr(null);
    if (!EMAIL_RE.test(to)) {
      setErr("Enter a valid email address.");
      return;
    }
    onStart();
    setSt({ step: "sending" });
    try {
      await sendEmailCode(to);
      setCode("");
      setSt({ step: "code", email: to, sentAt: Date.now() });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setSt({ step: "email" });
    }
  }

  async function verify(value: string) {
    if (st.step !== "code") return;
    if (!/^\d{6}$/.test(value)) {
      setErr("Enter the 6-digit code from the email.");
      return;
    }
    setErr(null);
    onStart();
    setSt({ step: "verifying", email: st.email, sentAt: st.sentAt });
    try {
      await verifyEmailCode(value);
      // Signing in with email here means the Brace wallet signs, even if a browser wallet was signing.
      selectSigner("embedded");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setCode("");
      setSt({ step: "code", email: st.email, sentAt: st.sentAt });
    }
  }

  // Signed in: the wallet is being created (or restored) and the modal closes when it is ready.
  if (auth.authenticated && creating) {
    return (
      <section className={s.email} aria-live="polite">
        <div className={s.working} data-testid="creating-wallet">
          {canRetry ? null : <span className="live-dot" aria-hidden="true" />}
          <span>
            Signed in as <b>{auth.user?.label}</b>. {canRetry ? "Your Brace wallet is not ready yet." : "Creating your Brace wallet…"}
          </span>
        </div>
        <p className={s.hint}>A Solana wallet secured by Privy. Only you can approve its transactions.</p>
        {authError ? (
          <p className={s.fieldErr} role="alert">
            {authError}
          </p>
        ) : null}
        {canRetry ? (
          <button type="button" className="btn btn-sm" onClick={() => void retryCreateWallet()} data-testid="retry-create-wallet">
            Try again
          </button>
        ) : null}
      </section>
    );
  }

  if (st.step === "code" || st.step === "verifying") {
    const wait = Math.max(0, RESEND_S - Math.floor((now - st.sentAt) / 1000));
    return (
      <section className={s.email} aria-live="polite">
        <form
          className={s.row}
          onSubmit={(e) => {
            e.preventDefault();
            void verify(code);
          }}
        >
          <label className="sr-only" htmlFor="connect-code">
            Code sent to {st.email}
          </label>
          <input
            ref={codeRef}
            id="connect-code"
            className={`${s.input} ${s.code} num`}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            placeholder="000000"
            value={code}
            disabled={st.step === "verifying"}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, "").slice(0, 6);
              setCode(v);
              if (v.length === 6) void verify(v);
            }}
            data-testid="email-code"
          />
          <button type="submit" className="btn btn-primary" disabled={st.step === "verifying" || code.length !== 6}>
            {st.step === "verifying" ? "Checking…" : "Verify"}
          </button>
        </form>
        <p className={s.hint}>
          Code sent to <b>{st.email}</b>.{" "}
          <button type="button" className={s.textBtn} onClick={() => setSt({ step: "email" })} disabled={st.step === "verifying"}>
            Change
          </button>
          {" · "}
          {wait > 0 ? (
            <span className="num">Resend in {wait}s</span>
          ) : (
            <button type="button" className={s.textBtn} onClick={() => void send(st.email)} disabled={st.step === "verifying"}>
              Resend code
            </button>
          )}
        </p>
        {err ? (
          <p key={err} className={`${s.fieldErr} toast-in`} role="alert">
            {err}
          </p>
        ) : null}
      </section>
    );
  }

  const sending = st.step === "sending";
  return (
    <section className={s.email}>
      <form
        className={s.row}
        onSubmit={(e) => {
          e.preventDefault();
          void send(email.trim());
        }}
        noValidate
      >
        <label className="sr-only" htmlFor="connect-email">
          Email
        </label>
        <input
          id="connect-email"
          className={s.input}
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          disabled={sending}
          onChange={(e) => setEmail(e.target.value)}
          data-testid="email-input"
        />
        <button type="submit" className="btn btn-primary" disabled={sending || !email.trim()}>
          {sending ? "Sending…" : "Continue"}
        </button>
      </form>
      <p className={s.hint}>We email you a 6-digit code. New accounts get a Solana wallet secured by Privy.</p>
      {err ? (
        <p key={err} className={`${s.fieldErr} toast-in`} role="alert">
          {err}
        </p>
      ) : null}
    </section>
  );
}

function WalletList({
  onStart,
  onConnected,
  onError,
}: {
  onStart: (name: string) => void;
  onConnected: (name: string) => void;
  onError: (m: string | null) => void;
}) {
  const w = useWallet();
  const [mobile, setMobile] = useState(false);
  const [here, setHere] = useState("");

  useEffect(() => {
    // Read the UA after mount so server and first client render agree.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMobile(isMobileUA(navigator.userAgent) && !inWalletBrowser(navigator.userAgent));
    setHere(window.location.href);
  }, []);

  const rows = useMemo(() => {
    const byName = new Map(w.wallets.map((x) => [x.name.toLowerCase(), x]));
    const featured = FEATURED.map((f) => ({ f, found: byName.get(f.name.toLowerCase()) ?? null }));
    const others = w.wallets.filter((x) => !FEATURED.some((f) => f.name.toLowerCase() === x.name.toLowerCase()));
    return { featured, others };
  }, [w.wallets]);

  async function pick(name: string) {
    onError(null);
    onStart(name);
    try {
      if (await connect(name)) onConnected(name);
      else onError(walletSnapshot().error ?? `${name} did not connect. Choose it again.`);
    } catch (e) {
      const err = toSignerError(e);
      onError(err.rejected ? `You declined in ${name}. Nothing was connected; choose a wallet to try again.` : err.code === "locked" ? `${name} is locked. Unlock it, then choose it again.` : err.message);
    }
  }

  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const mobileLink = (id: Featured["id"]) => MOBILE_WALLETS.find((m) => m.id === id);
  const browserConnected = w.browser?.name ?? null;

  return (
    <ul className={s.wallets} aria-label="Wallets">
      {rows.featured.map(({ f, found }) => {
        const icon = found?.icon ?? f.logo;
        const busy = w.connecting === f.name || (found ? w.connecting === found.name : false);
        const isOn = browserConnected?.toLowerCase() === f.name.toLowerCase();
        const logo = icon ? (
          // Wallet icons are data: URIs from the wallet itself, or Brace's own brand files.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={icon} alt="" width={28} height={28} className={s.logo} />
        ) : (
          <span className={s.logoText} aria-hidden="true">
            {f.name[0]}
          </span>
        );
        if (found) {
          return (
            <li key={f.id}>
              <button type="button" className={`${s.wallet} press`} onClick={() => void pick(found.name)} disabled={Boolean(w.connecting)} aria-busy={busy} data-testid={`wallet-${f.id}`}>
                {logo}
                <span className={s.wname}>{f.name}</span>
                <span className={s.tag} data-tone={isOn ? "on" : busy ? "busy" : "ready"}>
                  {busy ? "Connecting…" : isOn ? "Connected" : found.canSign || found.canSignAndSend ? "Detected" : "View only"}
                </span>
              </button>
            </li>
          );
        }
        const m = mobile ? mobileLink(f.id) : undefined;
        return (
          <li key={f.id}>
            <a
              className={`${s.wallet} press`}
              href={m ? m.browse(here, origin) : f.install}
              {...(m ? {} : { target: "_blank", rel: "noreferrer" })}
              data-testid={`wallet-${f.id}`}
            >
              {logo}
              <span className={s.wname}>{f.name}</span>
              <span className={s.tag} data-tone="off">
                {m ? "Open in app" : "Install"} <Icon name="external" size={12} />
              </span>
            </a>
          </li>
        );
      })}
      {rows.others.map((x) => (
        <li key={x.name}>
          <button type="button" className={`${s.wallet} press`} onClick={() => void pick(x.name)} disabled={Boolean(w.connecting)} aria-busy={w.connecting === x.name}>
            {/* Wallet icons are data: URIs from the wallet itself. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={x.icon} alt="" width={28} height={28} className={s.logo} />
            <span className={s.wname}>{x.name}</span>
            <span className={s.tag} data-tone={browserConnected === x.name ? "on" : w.connecting === x.name ? "busy" : "ready"}>
              {w.connecting === x.name ? "Connecting…" : browserConnected === x.name ? "Connected" : x.canSign || x.canSignAndSend ? "Detected" : "View only"}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
