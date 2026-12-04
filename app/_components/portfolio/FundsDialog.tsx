"use client";

import { useEffect, useRef, useState } from "react";
import { walletBalance, type WalletBalance } from "@/lib/terminal/account";
import type { BuildRequest } from "@/lib/trade/types";
import { fmtUsd } from "../../_lib/format";
import { SignerGate, useSigner } from "../trade/SignerGate";
import { TxReview } from "../trade/TxReview";
import { useLeg } from "../trade/useLeg";
import { fundsBlocked, MIN_SOL, type FundsMode, type Sub } from "./figures";
import { useLive } from "./live";
import s from "./portfolio.module.css";

export type { FundsMode, Sub } from "./figures";

/**
 * Deposit, withdraw and move USDC between Phoenix subaccounts. The buttons
 * always show; a button that cannot act says why. Every action is built and
 * simulated on mainnet first (lib/trade), reviewed with its fees, and signed
 * by the owner's own wallet; the account re-reads once it confirms.
 */
export function FundsButtons({
  owner,
  wallet,
  withdrawable,
  subs,
  active,
  loading,
  initial,
}: {
  owner: string;
  wallet: { usdc: number | null; sol: number | null } | null;
  withdrawable: number | null;
  subs: Sub[];
  active: boolean;
  loading: boolean;
  initial?: FundsMode | null;
}) {
  const [mode, setMode] = useState<FundsMode | null>(initial ?? null);
  const why = (m: FundsMode) => fundsBlocked(m, { active, loading, withdrawable, subs: subs.length });
  const transferWhy = why("transfer");
  return (
    <>
      <div className={s.fundBtns}>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setMode("deposit")} data-testid="deposit">
          Deposit
        </button>
        <button type="button" className="btn btn-sm" onClick={() => setMode("withdraw")} disabled={Boolean(why("withdraw")) && !loading} title={why("withdraw") ?? undefined} data-testid="withdraw">
          Withdraw
        </button>
        <button type="button" className="btn btn-sm" onClick={() => setMode("transfer")} disabled={Boolean(transferWhy)} title={transferWhy ?? undefined}>
          Transfer
        </button>
      </div>
      {transferWhy && active && !loading ? <p className={`tiny faint ${s.fundNote}`}>{transferWhy}</p> : null}
      {mode ? (
        <FundsDialog key={mode} owner={owner} mode={mode} wallet={wallet} withdrawable={withdrawable ?? 0} subs={subs} active={active} onClose={() => setMode(null)} />
      ) : null}
    </>
  );
}

function FundsDialog({
  owner,
  mode,
  wallet,
  withdrawable,
  subs,
  active,
  onClose,
}: {
  owner: string;
  mode: FundsMode;
  wallet: { usdc: number | null; sol: number | null } | null;
  withdrawable: number;
  subs: Sub[];
  active: boolean;
  onClose(): void;
}) {
  const { refresh } = useLive();
  const signer = useSigner(owner);
  const ref = useRef<HTMLDialogElement>(null);
  const [amount, setAmount] = useState("");
  const [from, setFrom] = useState(subs[0]?.index ?? 0);
  const [to, setTo] = useState(subs[1]?.index ?? 0);
  const [bal, setBal] = useState<WalletBalance | null>(wallet && wallet.usdc !== null && wallet.sol !== null ? { usdc: wallet.usdc, sol: wallet.sol } : null);
  const leg = useLeg(() => {
    // Phoenix and the RPC settle a moment after confirmation.
    setTimeout(() => {
      refresh();
      void walletBalance(owner).then((b) => b && setBal(b));
    }, 1200);
  });

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    void walletBalance(owner).then((b) => b && setBal(b));
  }, [owner]);

  const needsActivation = mode === "deposit" && !active;
  const max = mode === "deposit" ? (bal?.usdc ?? 0) : mode === "withdraw" ? withdrawable : (subs.find((x) => x.index === from)?.equity ?? 0);
  const value = Number(amount);
  const over = value > max + 1e-9;
  const valid = needsActivation || (Number.isFinite(value) && value > 0 && !over && (mode !== "transfer" || from !== to));
  const lowSol = bal !== null && bal.sol < MIN_SOL;
  const title = needsActivation ? "Activate your Phoenix account" : mode === "deposit" ? "Deposit USDC to Phoenix" : mode === "withdraw" ? "Withdraw USDC to your wallet" : "Transfer between subaccounts";
  const short = `${owner.slice(0, 4)}…${owner.slice(-4)}`;

  function request(): BuildRequest {
    const amt = Math.floor(value * 1e6) / 1e6;
    if (needsActivation) return { action: "activate", authority: owner };
    if (mode === "transfer") return { action: "transfer", authority: owner, fromSubaccount: from, toSubaccount: to, amount: amt };
    return { action: mode, authority: owner, amount: amt };
  }

  function close() {
    if (leg.state.phase === "signing") return;
    ref.current?.close();
    onClose();
  }

  const reviewing = leg.state.phase !== "idle";
  return (
    <dialog
      ref={ref}
      className={s.dialog}
      aria-labelledby="funds-h"
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      data-testid="funds-dialog"
    >
      <div className={s.dialogHead}>
        <h2 id="funds-h">{title}</h2>
        <button type="button" className={s.x} onClick={close} aria-label="Close">
          ×
        </button>
      </div>

      {!reviewing ? (
        <form
          className={s.dialogBody}
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) void leg.review(request());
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
                          {x.label} · {fmtUsd(x.equity, { cents: true })}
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
                  <input
                    inputMode="decimal"
                    autoFocus
                    value={amount}
                    onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                    placeholder="0.00"
                    aria-label="Amount in USDC"
                    aria-invalid={over || undefined}
                    data-testid="funds-amount"
                  />
                  <span className="faint">USDC</span>
                  <button type="button" className={s.max} onClick={() => setAmount(String(Math.floor(max * 100) / 100))} disabled={!(max >= 0.01)}>
                    Max
                  </button>
                </span>
              </label>
            </>
          )}
          <dl className={s.review}>
            {mode === "withdraw" ? (
              <div>
                <dt>Withdrawable now</dt>
                <dd className="num" data-ok="" data-testid="funds-withdrawable">
                  {fmtUsd(withdrawable, { cents: true })}
                </dd>
              </div>
            ) : null}
            <div>
              <dt>USDC in your wallet</dt>
              <dd className="num" data-ok="">
                {bal ? fmtUsd(bal.usdc, { cents: true }) : "…"}
              </dd>
            </div>
            <div>
              <dt>SOL for network fees</dt>
              <dd className="num" data-ok={lowSol ? undefined : ""}>
                {bal ? `${bal.sol.toFixed(4)} SOL` : "…"}
              </dd>
            </div>
            <div>
              <dt>Network fee</dt>
              <dd className="num" data-ok="">
                about 0.00001 SOL, shown exactly after simulation
              </dd>
            </div>
          </dl>
          {over ? <p className={s.warnText}>That is more than {mode === "deposit" ? "your wallet holds" : mode === "withdraw" ? "you can withdraw now" : "that subaccount holds"} ({fmtUsd(max, { cents: true })}).</p> : null}
          {lowSol ? (
            <p className={s.warnText}>
              Your wallet needs a little SOL (about {MIN_SOL}) to pay Solana network fees. Send some to {short} first.
            </p>
          ) : null}
          {mode === "deposit" && bal && bal.usdc === 0 && !needsActivation ? <p className={s.warnText}>No USDC in this wallet yet. Send USDC on Solana to {short}, then deposit it here.</p> : null}
          {mode === "withdraw" ? (
            <p className="tiny faint">Withdrawals keep the margin your open positions need; what is left is withdrawable. USDC lands in {short}.</p>
          ) : null}
          <button type="submit" className="btn btn-primary" disabled={!valid} data-testid="funds-review">
            {needsActivation ? "Review activation" : `Review ${mode}`}
          </button>
          {signer.state !== "ready" ? <SignerGate owner={owner} action={mode} /> : null}
          <p className="tiny faint">Brace builds and simulates the transaction on Solana mainnet; you sign it in your wallet. Nothing moves until you do.</p>
        </form>
      ) : (
        <div className={s.dialogBody}>
          <TxReview
            state={leg.state}
            onSign={() => void leg.sign()}
            onCancel={() => leg.reset()}
            onRetry={() => void leg.review(request())}
            signLabel={mode === "deposit" ? "Sign and deposit" : mode === "withdraw" ? "Sign and withdraw" : "Sign and transfer"}
            blocked={leg.state.phase === "review" && signer.state !== "ready" ? "Connect the account's wallet to sign." : null}
          />
          {leg.state.phase === "review" && signer.state !== "ready" ? <SignerGate owner={owner} action={mode} /> : null}
          {leg.state.phase === "done" ? (
            <>
              <p className="small" role="status" data-testid="funds-done">
                {mode === "withdraw" ? "Withdrawn. Balances update in a moment." : mode === "deposit" ? "Deposited. Balances update in a moment." : "Moved. Balances update in a moment."}
              </p>
              <button type="button" className="btn btn-primary" onClick={close}>
                Done
              </button>
            </>
          ) : null}
        </div>
      )}
    </dialog>
  );
}
