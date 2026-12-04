"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { signIn, useAuth } from "@/lib/auth/store";
import { buildLeg, explorerTx, LegError, signAndRelay } from "@/lib/trade/client";
import type { BuildRequest, BuildResult, TxStatus } from "@/lib/trade/types";
import { useWallet } from "@/lib/wallet/store";
import { fmtUsd } from "../../_lib/format";
import s from "./portfolio.module.css";

export type FundsMode = "deposit" | "withdraw" | "transfer";

export interface Sub {
  index: number;
  label: string;
  equity: number;
}

type Step = { k: "edit" } | { k: "building" } | { k: "review"; build: BuildResult } | { k: "signing"; build: BuildResult } | { k: "done"; status: TxStatus } | { k: "error"; message: string };

/**
 * Deposit, withdraw and move USDC between Phoenix subaccounts. Every action
 * is built and simulated on mainnet by Brace's server first (lib/trade), shown
 * in words with its fees, and only then signed by the user's own wallet
 * (Privy or an extension). Brace never holds a key.
 */
export function FundsButtons({ address, usdc, withdrawable, subs, active, initial }: { address: string; usdc: number | null; withdrawable: number; subs: Sub[]; active: boolean; initial?: FundsMode | null }) {
  const [mode, setMode] = useState<FundsMode | null>(initial ?? null);
  return (
    <>
      <div className={s.fundBtns}>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setMode("deposit")}>
          Deposit
        </button>
        <button type="button" className="btn btn-sm" onClick={() => setMode("withdraw")} disabled={!active}>
          Withdraw
        </button>
        <button type="button" className="btn btn-sm" onClick={() => setMode("transfer")} disabled={!active || subs.length < 2}>
          Transfer
        </button>
      </div>
      {mode ? <FundsDialog key={mode} address={address} mode={mode} usdc={usdc} withdrawable={withdrawable} subs={subs} active={active} onClose={() => setMode(null)} /> : null}
    </>
  );
}

function FundsDialog({ address, mode, usdc, withdrawable, subs, active, onClose }: { address: string; mode: FundsMode; usdc: number | null; withdrawable: number; subs: Sub[]; active: boolean; onClose(): void }) {
  const router = useRouter();
  const wallet = useWallet();
  const auth = useAuth();
  const ref = useRef<HTMLDialogElement>(null);
  const [amount, setAmount] = useState("");
  const [from, setFrom] = useState(subs[0]?.index ?? 0);
  const [to, setTo] = useState(subs[1]?.index ?? 0);
  const [step, setStep] = useState<Step>({ k: "edit" });

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const mine = wallet.address === address;
  const needsActivation = mode === "deposit" && !active;
  const max = mode === "deposit" ? (usdc ?? 0) : mode === "withdraw" ? withdrawable : (subs.find((x) => x.index === from)?.equity ?? 0);
  const value = Number(amount);
  const valid = needsActivation || (Number.isFinite(value) && value > 0 && value <= max + 1e-9 && (mode !== "transfer" || from !== to));
  const title = needsActivation ? "Activate your Phoenix account" : mode === "deposit" ? "Deposit USDC" : mode === "withdraw" ? "Withdraw USDC" : "Transfer between subaccounts";

  async function review() {
    setStep({ k: "building" });
    const req: BuildRequest = needsActivation
      ? { action: "activate", authority: address }
      : mode === "transfer"
        ? { action: "transfer", authority: address, fromSubaccount: from, toSubaccount: to, amount: value }
        : { action: mode, authority: address, amount: value };
    try {
      setStep({ k: "review", build: await buildLeg(req) });
    } catch (e) {
      setStep({ k: "error", message: e instanceof Error ? e.message : "Could not build the transaction." });
    }
  }

  async function sign(build: BuildResult) {
    setStep({ k: "signing", build });
    try {
      const status = await signAndRelay(build);
      setStep({ k: "done", status });
      if (status.state === "confirmed" || status.state === "sent") router.refresh();
    } catch (e) {
      setStep({ k: "error", message: e instanceof LegError || e instanceof Error ? e.message : "Signing failed." });
    }
  }

  function close() {
    ref.current?.close();
    onClose();
  }

  return (
    <dialog ref={ref} className={s.dialog} aria-labelledby="funds-h" onClose={onClose} onCancel={close}>
      <div className={s.dialogHead}>
        <h2 id="funds-h">{title}</h2>
        <button type="button" className={s.x} onClick={close} aria-label="Close">
          ×
        </button>
      </div>

      {!mine ? (
        <div className={s.dialogBody}>
          <p className="small muted">Moving funds needs the wallet that owns this account to sign.</p>
          {auth.authenticated ? (
            <p className="small">Switch the signing wallet in the account menu to {address.slice(0, 4)}…{address.slice(-4)}.</p>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => signIn()}>
              Sign in
            </button>
          )}
        </div>
      ) : step.k === "edit" || step.k === "building" ? (
        <form
          className={s.dialogBody}
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) void review();
          }}
        >
          {needsActivation ? (
            <p className="small muted">This wallet has no Phoenix trader account yet. Activation registers one (Phoenix co-signs it); deposit right after.</p>
          ) : (
            <>
              {mode === "transfer" ? (
                <div className={s.subPick}>
                  <label>
                    <span className="kicker">From</span>
                    <select value={from} onChange={(e) => setFrom(Number(e.target.value))}>
                      {subs.map((x) => (
                        <option key={x.index} value={x.index}>
                          {x.label} · {fmtUsd(x.equity)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="kicker">To</span>
                    <select value={to} onChange={(e) => setTo(Number(e.target.value))}>
                      {subs.map((x) => (
                        <option key={x.index} value={x.index}>
                          {x.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ) : null}
              <label className={s.amount}>
                <span className="kicker">Amount</span>
                <span className={s.amountField}>
                  <input inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="0.00" aria-label="Amount in USDC" />
                  <span className="faint">USDC</span>
                  <button type="button" className={s.max} onClick={() => setAmount(String(Math.floor(max * 100) / 100))}>
                    Max
                  </button>
                </span>
                <span className="tiny faint">
                  {mode === "deposit" ? `In your wallet: ${usdc === null ? "—" : fmtUsd(usdc)}` : mode === "withdraw" ? `Withdrawable now: ${fmtUsd(withdrawable)}` : `Available: ${fmtUsd(max)}`}
                </span>
              </label>
            </>
          )}
          <button type="submit" className="btn btn-primary" disabled={!valid || step.k === "building"}>
            {step.k === "building" ? "Simulating…" : "Review"}
          </button>
          <p className="tiny faint">Brace builds and simulates the transaction on Solana mainnet; you sign it in your wallet. Nothing moves until you do.</p>
        </form>
      ) : step.k === "review" || step.k === "signing" ? (
        <div className={s.dialogBody}>
          <p className={s.summary}>{step.build.summary}</p>
          <dl className={s.review}>
            <div>
              <dt>Simulation</dt>
              <dd data-ok={step.build.simulation.ok ? "" : undefined}>{step.build.simulation.ok ? "Passed on mainnet" : (step.build.simulation.error ?? "Failed")}</dd>
            </div>
            <div>
              <dt>Network fee</dt>
              <dd className="num">{(step.build.fees.networkLamports / 1e9).toFixed(6)} SOL</dd>
            </div>
          </dl>
          {step.build.notes?.map((x) => (
            <p key={x} className="tiny faint">
              {x}
            </p>
          ))}
          <div className={s.dialogActions}>
            <button type="button" className="btn btn-ghost" onClick={() => setStep({ k: "edit" })}>
              Back
            </button>
            <button type="button" className="btn btn-primary" disabled={!step.build.simulation.ok || step.k === "signing"} onClick={() => void sign(step.build)}>
              {step.k === "signing" ? "Waiting for your wallet…" : "Sign and send"}
            </button>
          </div>
        </div>
      ) : step.k === "done" ? (
        <div className={s.dialogBody}>
          <p className={s.summary}>{step.status.state === "confirmed" ? "Confirmed on Solana." : step.status.state === "sent" ? "Sent. Confirming…" : step.status.state === "expired" ? "The transaction expired before it landed. Nothing moved." : `Failed: ${step.status.error}`}</p>
          {step.status.signature ? (
            <a href={explorerTx(step.status.signature)} target="_blank" rel="noreferrer" className="link small">
              View on Solscan ↗
            </a>
          ) : null}
          <button type="button" className="btn" onClick={close}>
            Done
          </button>
        </div>
      ) : (
        <div className={s.dialogBody}>
          <p className={s.summary} role="alert">
            {step.message}
          </p>
          <button type="button" className="btn" onClick={() => setStep({ k: "edit" })}>
            Try again
          </button>
        </div>
      )}
    </dialog>
  );
}
