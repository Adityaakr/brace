"use client";

import { useEffect, useRef, useState } from "react";
import { fundWallet, useAuth } from "@/lib/auth/store";
import { SignerGate } from "../../_components/trade/SignerGate";
import { walletBalance, type WalletBalance } from "@/lib/terminal/account";
import { usd } from "@/lib/terminal/format";
import { useSlice } from "@/lib/terminal/store";
import { useTerminal } from "./context";
import d from "./dialog.module.css";

const MIN_SOL = 0.003;

/** Move USDC between the wallet and Phoenix. The amount then goes through the same simulate → review → sign flow as an order. */
export function FundsDialog({ kind, onClose }: { kind: "deposit" | "withdraw"; onClose: () => void }) {
  const { authority: signer, viewer, account, transact } = useTerminal();
  // The account's owner: the signed-in wallet, else the account on screen (the review then asks for its wallet).
  const authority = signer ?? viewer;
  const status = useSlice(account.status);
  const acct = status.phase === "ready" ? status.data : null;
  const [bal, setBal] = useState<WalletBalance | null>(null);
  const [amount, setAmount] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  const auth = useAuth();
  const embedded = auth.wallets.some((w) => w.address === authority && w.kind === "embedded");

  useEffect(() => {
    ref.current?.showModal();
    if (authority) void walletBalance(authority).then(setBal);
  }, [authority]);

  const max = kind === "deposit" ? bal?.usdc ?? 0 : acct?.withdrawable ?? 0;
  const v = Number(amount);
  const ok = authority && v > 0 && v <= max + 1e-9;
  const lowSol = bal !== null && bal.sol < MIN_SOL;

  return (
    <dialog ref={ref} className={d.dialog} onCancel={onClose} aria-labelledby="funds-title">
      <header className={d.head}>
        <h2 id="funds-title">{kind === "deposit" ? "Deposit USDC to Phoenix" : "Withdraw USDC to your wallet"}</h2>
        <button type="button" className={d.x} onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      <div className={d.body}>
        <label className={d.field}>
          <input inputMode="decimal" placeholder="0.00" autoFocus value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} aria-label="Amount in USDC" />
          <span>USDC</span>
          <button type="button" className={d.max} onClick={() => setAmount(String(Math.floor(max * 100) / 100))} disabled={!max}>
            Max
          </button>
        </label>
        <dl className={d.rows}>
          <div>
            <dt>In your wallet</dt>
            <dd>{bal ? usd(bal.usdc) : "…"}</dd>
          </div>
          <div>
            <dt>On Phoenix (withdrawable)</dt>
            <dd>{acct ? usd(acct.withdrawable) : "…"}</dd>
          </div>
          <div>
            <dt>SOL for network fees</dt>
            <dd>{bal ? `${bal.sol.toFixed(4)} SOL` : "…"}</dd>
          </div>
        </dl>
        {lowSol ? <p className={d.warn}>Your wallet needs a little SOL (about 0.003) to pay Solana network fees. Send some to {authority?.slice(0, 4)}…{authority?.slice(-4)} first.</p> : null}
        {authority && !signer ? <SignerGate owner={authority} action={kind} /> : null}
        {kind === "deposit" && bal && bal.usdc === 0 ? (
          <p className={d.warn}>No USDC in this wallet yet. Send USDC on Solana to your address, then deposit it here.</p>
        ) : null}
        {v > max + 1e-9 ? <p className={d.warn}>That is more than {kind === "deposit" ? "your wallet holds" : "you can withdraw"}.</p> : null}
        <button
          type="button"
          className={d.cta}
          disabled={!ok}
          onClick={() => {
            if (!authority) return;
            transact({
              req: { action: kind, authority, amount: Math.floor(v * 1e6) / 1e6 },
              title: `${kind === "deposit" ? "Deposit" : "Withdraw"} ${usd(v)} USDC`,
              signLabel: kind === "deposit" ? "Sign and deposit" : "Sign and withdraw",
            });
            onClose();
          }}
        >
          Review {kind}
        </button>
        <p className={d.fine}>
          {kind === "deposit"
            ? "Deposits move USDC from your wallet into your Phoenix cross-margin account."
            : "Withdrawals keep enough margin for your open positions; Phoenix may queue large ones briefly."}
        </p>
        {authority ? (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button type="button" className={d.max} onClick={() => navigator.clipboard?.writeText(authority)}>
              Copy wallet address
            </button>
            {kind === "deposit" && embedded ? (
              <button type="button" className={d.max} onClick={() => void fundWallet(authority).then(() => walletBalance(authority).then(setBal))}>
                Buy or transfer USDC
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </dialog>
  );
}
