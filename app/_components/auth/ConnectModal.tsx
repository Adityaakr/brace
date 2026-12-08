"use client";

/**
 * Brace's connect modal, the one way in for every "Sign in" and "Connect
 * wallet" in the app. Two steps in one dialog:
 *
 * - **Log in or sign up** (when this deployment has a Privy app id): email,
 *   then a 6-digit code entered here, signs the trader in through Privy; a
 *   Solana wallet is created for them on first sign-in, its key held in
 *   Privy's enclave. "Continue with Wallet" opens the second step.
 * - **Connect a wallet**: Phantom, Solflare, Backpack, MetaMask, Nightly and
 *   any other Solana wallet in this browser, connected directly through
 *   Wallet Standard. On a phone without one, each opens Brace inside the
 *   wallet's own browser. With no Privy app id (CI, forks), or when the app
 *   asks for a wallet ("Switch wallet"), the modal opens here.
 *
 * A centered card on desktop, a bottom sheet on phones. It closes itself once
 * the signer the trader asked for is ready.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { closeConnect, retryCreateWallet, sendEmailCode, useAuth, verifyEmailCode } from "@/lib/auth/store";
import { braceNetwork } from "@/lib/wallet/network";
import { MOBILE_WALLETS, inWalletBrowser, isMobileUA } from "@/lib/wallet/deeplinks";
import { toSignerError } from "@/lib/wallet/errors";
import { connect, selectSigner, useWallet, walletSnapshot } from "@/lib/wallet/store";
import { Wordmark } from "../Brand";
import { Icon } from "../Icon";
import { SourceBadge } from "../SourceBadge";
import s from "./connect.module.css";

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const RESEND_S = 30;
/** A mouse or trackpad: focusing a field will not raise a keyboard over the sheet. */
const fine = () => window.matchMedia("(hover: hover) and (pointer: fine)").matches;

interface Featured {
  id: "phantom" | "solflare" | "backpack" | "metamask" | "nightly";
  name: string;
  /** Brand files in public/brands: each wallet's own icon (its Wallet Standard / adapter icon). */
  logo: string;
  install: string;
}
const FEATURED: Featured[] = [
  { id: "phantom", name: "Phantom", logo: "/brands/phantom.svg", install: "https://phantom.com/download" },
  { id: "solflare", name: "Solflare", logo: "/brands/solflare.svg", install: "https://solflare.com/download" },
  { id: "backpack", name: "Backpack", logo: "/brands/backpack.png", install: "https://backpack.app/download" },
  { id: "metamask", name: "MetaMask", logo: "/brands/metamask.svg", install: "https://metamask.com/download" },
  { id: "nightly", name: "Nightly", logo: "/brands/nightly.svg", install: "https://nightly.app/download" },
];

// "signed": the code was accepted (the account then signs in and gets its wallet).
type EmailStep =
  | { step: "email" }
  | { step: "sending" }
  | { step: "code"; email: string; sentAt: number }
  | { step: "verifying"; email: string; sentAt: number }
  | { step: "signed"; email: string; sentAt: number };
type Step = "start" | "wallets";

export default function ConnectModal() {
  const auth = useAuth();
  const wallet = useWallet();
  const ref = useRef<HTMLDialogElement>(null);
  const open = auth.modal !== null;
  // The view it was opened with, kept while it fades out (closing sets auth.modal to null).
  const [lastView, setLastView] = useState<"all" | "wallets">(auth.modal ?? "all");
  if (auth.modal && auth.modal !== lastView) setLastView(auth.modal);
  const view = auth.modal ?? lastView;
  const emailOn = auth.configured && view === "all";

  const [step, setStep] = useState<Step>(emailOn ? "start" : "wallets");
  const [email, setEmail] = useState<EmailStep>({ step: "email" });
  // The address typed so far: kept across steps, so Back from the wallets finds it again.
  const [address, setAddress] = useState("");

  // Close once the signer the trader asked for here is ready: the embedded wallet after email
  // sign-in, or the very browser wallet they picked (not whichever wallet was already signing).
  // A wallet counts once its connect() resolved: a wallet already signing must not read as
  // "You're in" before it answers (or after it declines).
  const [armed, setArmed] = useState<null | { kind: "email" } | { kind: "wallet"; name: string; answered: boolean }>(null);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Each opening starts fresh, reset in the same render that opens it (not one render later, so
  // the first frame never shows the last visit's step). A code still awaited, or one being sent or
  // checked, stays; a finished sign-in goes back to an empty email field. An email sign-in still
  // under way (a code being checked, or the account's wallet being set up) stays armed, so the
  // modal still closes when that wallet is ready.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      const settingUp = auth.authenticated && (auth.creatingWallet || !wallet.embedded);
      setError(null);
      setDone(false);
      setArmed(emailOn && (email.step === "verifying" || settingUp) ? { kind: "email" } : null);
      setStep(emailOn ? "start" : "wallets");
      if (email.step === "signed") {
        setAddress("");
        setEmail({ step: "email" });
      }
    }
  }

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // With a mouse, start in the email field; on touch screens the keyboard would cover the sheet.
      if (fine()) d.querySelector<HTMLInputElement>("#connect-email, #connect-code")?.focus();
    } else if (!open && d.open) d.close();
  }, [open]);

  // Moving between steps moves focus into the new step (the control that was used is gone).
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    const sel = focusNext.current;
    focusNext.current = null;
    if (sel) ref.current?.querySelector<HTMLElement>(sel)?.focus();
  }, [step, email.step]);
  const toWallets = () => {
    focusNext.current = "[data-wallet-row]";
    setError(null);
    setStep("wallets");
  };
  const toStart = () => {
    focusNext.current = '[data-testid="connect-wallets"]';
    setError(null);
    setStep("start");
  };
  const toEmail = () => {
    focusNext.current = fine() ? "#connect-email" : null;
    setEmail({ step: "email" });
  };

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
  const creating = auth.creatingWallet || (auth.authenticated && !wallet.embedded);
  // A code is awaited (not once the account is signed in and its wallet is being set up).
  const codeStep = (email.step === "code" || email.step === "verifying" || email.step === "signed") && !(auth.authenticated && creating);
  const onWallets = step === "wallets";

  let title: string;
  let lede: ReactNode = null;
  const codeTo = email.step === "code" || email.step === "verifying" || email.step === "signed" ? email.email : "";
  if (done) {
    title = "You're in";
    lede = "Your wallet is ready to sign.";
  } else if (onWallets) {
    title = view === "wallets" && auth.authenticated ? "Sign with a wallet" : "Connect a wallet";
    lede =
      view === "wallets" && auth.authenticated
        ? "Sign with a browser wallet. Switch back from the account menu."
        : "Phantom, Solflare and other Solana wallets. You approve every transaction in your wallet.";
  } else if (auth.authenticated && creating) {
    title = "Setting up your wallet";
  } else if (codeStep) {
    title = "Check your email";
    lede = (
      <>
        Enter the 6-digit code we sent to <b>{codeTo}</b>.
      </>
    );
  } else {
    title = "Log in or sign up";
  }
  // Back: from wallets to email (when email is offered), or from the code to the email field.
  const back: "start" | "email" | null = done ? null : onWallets && emailOn ? "start" : !onWallets && email.step === "code" ? "email" : null;

  return (
    <dialog
      ref={ref}
      className={`${s.modal} dialog-in`}
      aria-labelledby="connect-title"
      data-testid="connect-modal"
      data-connect=""
      data-step={done ? "done" : onWallets ? "wallets" : codeStep ? "code" : "start"}
      onCancel={(e) => {
        e.preventDefault();
        closeConnect();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeConnect();
      }}
    >
      <div className={s.card}>
        <span className={s.grab} aria-hidden="true" />
        <header className={s.head}>
          {back ? (
            <button type="button" className={`${s.round} press`} onClick={() => (back === "start" ? toStart() : toEmail())} aria-label="Back" data-testid="connect-back">
              <span className={s.backIcon}>
                <Icon name="arrow" size={17} />
              </span>
            </button>
          ) : (
            <span className={s.roundSpacer} aria-hidden="true" />
          )}
          <span className={s.lockup}>
            <Wordmark size={19} />
          </span>
          <button type="button" className={`${s.round} press`} onClick={() => closeConnect()} aria-label="Close">
            <Icon name="close" size={16} />
          </button>
        </header>

        <div key={`${done}-${step}-${codeStep}`} className={`${s.titles} swap`}>
          <h2 id="connect-title" className={s.title}>
            {title}
          </h2>
          {onWallets && !done ? (
            // On the wallet step a failed connect takes the lede's place, in the same two lines.
            <div className={s.ledeSlot}>
              {error ? (
                <p key={error} className={`${s.lede} ${s.ledeErr} toast-in`} role="alert" data-testid="connect-error">
                  {error}
                </p>
              ) : (
                <p className={s.lede}>{lede}</p>
              )}
            </div>
          ) : lede ? (
            <p className={s.lede}>{lede}</p>
          ) : null}
        </div>

        {done ? (
          <Success />
        ) : onWallets ? (
          <div key="wallets" className={`${s.body} swap`}>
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
            {!auth.configured && view === "all" ? <p className={s.note}>Email sign-in is off on this deployment; connect a wallet instead.</p> : null}
          </div>
        ) : (
          <div key="start" className={`${s.body} swap`}>
            <EmailSection
              st={email}
              setSt={setEmail}
              address={address}
              setAddress={setAddress}
              onStart={() => {
                setArmed({ kind: "email" });
                setError(null);
              }}
              onAnotherEmail={() => toEmail()}
              creating={creating}
              canRetry={auth.authenticated && auth.phase === "ready" && !auth.creatingWallet && auth.wallets.length === 0}
              authError={auth.error}
            />
            {codeStep ? null : (
              <>
                <div className={s.or} role="separator">
                  <span>or</span>
                </div>
                <button type="button" className={`${s.alt} press`} onClick={toWallets} data-testid="connect-wallets">
                  <span className={s.altIcon} aria-hidden="true">
                    <Icon name="wallet" size={18} />
                  </span>
                  <span className={s.altLabel}>Continue with Wallet</span>
                  <span className={s.stack} aria-hidden="true">
                    {FEATURED.slice(0, 3).map((f) => (
                      <span key={f.id} className={s.stackTile}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={f.logo} alt="" width={14} height={14} />
                      </span>
                    ))}
                  </span>
                </button>
              </>
            )}
          </div>
        )}

        <footer className={s.foot}>
          <p className={s.terms}>
            By continuing, you agree to the{" "}
            <a href="/terms" target="_blank" rel="noopener">
              Terms of Service
            </a>
            .
          </p>
          <p className={s.keys}>
            <span className={s.net} data-test={net.test ? "true" : undefined}>
              <SourceBadge source="solana" label={net.label} />
            </span>
            <span aria-hidden="true">·</span>
            <span>Brace never holds your keys</span>
          </p>
        </footer>
      </div>
    </dialog>
  );
}

function Success() {
  const w = useWallet();
  return (
    <div className={`${s.success} swap`} role="status" data-testid="connect-success">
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
  st,
  setSt,
  address: email,
  setAddress: setEmail,
  onStart,
  onAnotherEmail,
  creating,
  canRetry,
  authError,
}: {
  st: EmailStep;
  setSt: (s: EmailStep) => void;
  address: string;
  setAddress: (v: string) => void;
  onStart: () => void;
  onAnotherEmail: () => void;
  creating: boolean;
  canRetry: boolean;
  authError: string | null;
}) {
  const auth = useAuth();
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const codeRef = useRef<HTMLInputElement>(null);

  const waitingCode = st.step === "code" || st.step === "verifying" || st.step === "signed";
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
      setSt({ step: "signed", email: st.email, sentAt: st.sentAt });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setCode("");
      setSt({ step: "code", email: st.email, sentAt: st.sentAt });
    }
  }

  // Signed in: the wallet is being created (or restored) and the modal closes when it is ready.
  if (auth.authenticated && creating) {
    return (
      <section key="creating" className={`${s.email} swap`} aria-live="polite">
        <div className={s.working} data-testid="creating-wallet">
          {canRetry ? null : <span className="live-dot" aria-hidden="true" />}
          <span className={s.workText}>
            <span>
              Signed in as <b>{auth.user?.label}</b>
            </span>
            <span className={s.workState}>{canRetry ? "Your Brace wallet is not ready yet." : "Creating your Brace wallet…"}</span>
          </span>
        </div>
        <p className={s.hint}>A Solana wallet secured by Privy. Only you can approve its transactions.</p>
        {authError ? (
          <p className={s.fieldErr} role="alert">
            {authError}
          </p>
        ) : null}
        {canRetry ? (
          <button type="button" className={`${s.cta} press`} onClick={() => void retryCreateWallet()} data-testid="retry-create-wallet">
            Try again
          </button>
        ) : null}
      </section>
    );
  }

  if (st.step === "code" || st.step === "verifying" || st.step === "signed") {
    const wait = Math.max(0, RESEND_S - Math.floor((now - st.sentAt) / 1000));
    const verifying = st.step !== "code";
    return (
      <section key="code" className={`${s.email} swap`} aria-live="polite">
        <form
          className={s.form}
          onSubmit={(e) => {
            e.preventDefault();
            void verify(code);
          }}
        >
          <label className={s.label} htmlFor="connect-code">
            Code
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
            disabled={verifying}
            aria-describedby="connect-code-hint"
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, "").slice(0, 6);
              setCode(v);
              if (v.length === 6) void verify(v);
            }}
            data-testid="email-code"
          />
          <button type="submit" className={`${s.cta} press`} disabled={verifying || code.length !== 6}>
            {verifying ? "Checking…" : "Verify"}
          </button>
        </form>
        <p className={s.hint} id="connect-code-hint">
          {wait > 0 ? (
            <span className="num">Resend in {wait}s</span>
          ) : (
            <button type="button" className={s.textBtn} onClick={() => void send(st.email)} disabled={verifying}>
              Resend code
            </button>
          )}
          {" · "}
          <button type="button" className={s.textBtn} onClick={onAnotherEmail} disabled={verifying}>
            Use another email
          </button>
        </p>
        <div className={s.slotOne}>
          {err ? (
            <p key={err} className={`${s.fieldErr} toast-in`} role="alert">
              {err}
            </p>
          ) : null}
        </div>
      </section>
    );
  }

  const sending = st.step === "sending";
  const valid = EMAIL_RE.test(email.trim());
  return (
    <section key="email" className={s.email}>
      <form
        className={s.form}
        onSubmit={(e) => {
          e.preventDefault();
          void send(email.trim());
        }}
        noValidate
      >
        <label className={s.label} htmlFor="connect-email">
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
        <button type="submit" className={`${s.cta} press`} disabled={sending || !valid}>
          {sending ? "Sending code…" : "Continue"}
        </button>
      </form>
      <div className={s.slot}>
        {err ? (
          <p key={err} className={`${s.fieldErr} toast-in`} role="alert">
            {err}
          </p>
        ) : (
          <p className={s.hint}>We email you a 6-digit code. New accounts get a Solana wallet secured by Privy.</p>
        )}
      </div>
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
  // The modal is client-only (dynamic, ssr: false in AuthIsland), so the browser is known at first render.
  const [mobile] = useState(() => isMobileUA(navigator.userAgent) && !inWalletBrowser(navigator.userAgent));
  const here = typeof window === "undefined" ? "" : window.location.href;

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
        const busy = w.connecting === f.name || (found ? w.connecting === found.name : false);
        const isOn = browserConnected?.toLowerCase() === f.name.toLowerCase();
        const logo = (
          <span className={s.tile} aria-hidden="true">
            {/* The wallet's own mark, from public/brands. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={f.logo} alt="" width={22} height={22} />
          </span>
        );
        if (found) {
          return (
            <li key={f.id}>
              <button type="button" className={`${s.wallet} press`} onClick={() => void pick(found.name)} disabled={Boolean(w.connecting)} aria-busy={busy} data-testid={`wallet-${f.id}`} data-wallet-row="">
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
              data-wallet-row=""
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
            <span className={s.tile} data-own="" aria-hidden="true">
              {/* Another wallet's icon: the data: URI the wallet registered. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={x.icon} alt="" width={34} height={34} />
            </span>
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
