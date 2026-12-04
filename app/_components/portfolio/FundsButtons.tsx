"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { fundsBlocked, type FundsMode, type Sub } from "./figures";
import s from "./portfolio.module.css";

// The dialog (review, signing, wallet gate) loads when a button is pressed, not with the page.
const FundsDialog = dynamic(() => import("./FundsDialog").then((m) => m.FundsDialog), { ssr: false });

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

