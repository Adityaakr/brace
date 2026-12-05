"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { signedUsd, usd } from "@/lib/terminal/format";
import { useSlice } from "@/lib/terminal/store";
import { usePlans } from "../../_components/trade/usePlans";
import { useTerminal } from "./context";
import { SignInCta } from "./SignInCta";
import a from "./account.module.css";

// The plan runner (prompts when a scheduled leg falls due) loads only when there is a plan.
const ArmedPlays = dynamic(() => import("../../_components/trade/ArmedPlays").then((m) => m.ArmedPlays), { ssr: false });

interface ChainPlay {
  address: string;
  phase: { phase: string; opensAt?: string; closesAt?: string };
}

/** Margin summary, funds, and every Neutralize play the wallet has armed with its next step. */
export function AccountPanel() {
  const { account, authority, viewer, funds, transact } = useTerminal();
  const owner = authority ?? viewer;
  const status = useSlice(account.status);
  const acct = status.phase === "ready" ? status.data : status.phase === "error" ? status.last : null;
  const plans = usePlans().filter((p) => p.authority === viewer);
  const chain = useChainPlays(viewer);

  if (!viewer) {
    return (
      <div className={a.panel}>
        <h2 className={a.title}>Account</h2>
        <p className={a.lead}>Sign in with email, Google or a Solana wallet. Brace creates a self-custodied wallet for you if you do not have one.</p>
        <SignInCta className={a.primary} />
        <ul className={a.points}>
          <li>Every order is simulated on mainnet before you sign</li>
          <li>Liq odds through the next release, on every order and position</li>
          <li>Neutralize any position before a print: cut, shield or hedge, and you sign</li>
        </ul>
      </div>
    );
  }
  if (!acct) {
    return (
      <div className={a.panel}>
        <h2 className={a.title}>Account</h2>
        <p className={a.lead}>{status.phase === "error" ? status.message : "Reading your Phoenix account…"}</p>
      </div>
    );
  }
  if ((acct.state === "missing" || acct.state === "uninitialized") && owner) {
    return (
      <div className={a.panel}>
        <h2 className={a.title}>Activate trading</h2>
        <p className={a.lead}>
          Your wallet has no Phoenix account yet. Activation is one transaction: Phoenix co-signs as onboarder, your wallet pays a few cents of rent.
        </p>
        <button
          type="button"
          className={a.primary}
          onClick={() => transact({ req: { action: "activate", authority: owner }, title: "Activate your Phoenix account", signLabel: "Sign and activate" })}
        >
          Activate Phoenix account
        </button>
        <p className={a.fine}>Then deposit USDC to start trading.</p>
      </div>
    );
  }

  const usage = acct.equity > 0 ? Math.min(1, acct.initialMargin / acct.equity) : 0;
  const mmUsage = acct.equity > 0 ? Math.min(1, acct.maintenanceMargin / acct.equity) : 0;
  const dueSoon = chain.filter((p) => p.phase.phase === "cut-due" || p.phase.phase === "restore-due").length;

  return (
    <div className={a.panel}>
      <div className={a.headRow}>
        <h2 className={a.title}>Account</h2>
        <span className={a.tier} data-tier={acct.riskTier.toLowerCase()}>
          {acct.state === "reduceOnly" ? "Reduce only" : acct.riskTier}
        </span>
      </div>
      <div className={a.equity}>
        <span>Equity</span>
        <b>{usd(acct.equity)}</b>
        <span className={acct.unrealizedPnl >= 0 ? a.up : a.down}>{signedUsd(acct.unrealizedPnl)} unrealized</span>
      </div>
      <dl className={a.stats}>
        <div>
          <dt>Available to trade</dt>
          <dd>{usd(acct.available)}</dd>
        </div>
        <div>
          <dt>Withdrawable</dt>
          <dd>{usd(acct.withdrawable)}</dd>
        </div>
        <div>
          <dt>Initial margin</dt>
          <dd>{usd(acct.initialMargin)}</dd>
        </div>
        <div>
          <dt>Maintenance</dt>
          <dd>{usd(acct.maintenanceMargin)}</dd>
        </div>
      </dl>
      <div className={a.meter} aria-label={`Margin used ${(usage * 100).toFixed(0)}%`}>
        <div className={a.bar}>
          <i style={{ width: `${usage * 100}%` }} />
          <b style={{ left: `${mmUsage * 100}%` }} title="Maintenance margin" />
        </div>
        <span>{(usage * 100).toFixed(0)}% margin used</span>
      </div>
      <div className={a.buttons}>
        <button type="button" className={a.primary} onClick={() => funds("deposit")} data-testid="terminal-deposit">
          Deposit
        </button>
        <button
          type="button"
          className={a.secondary}
          onClick={() => funds("withdraw")}
          disabled={acct.withdrawable < 0.01}
          title={acct.withdrawable < 0.01 ? "Nothing withdrawable: open positions use all the margin." : `Up to ${usd(acct.withdrawable)} to your wallet`}
          data-testid="terminal-withdraw"
        >
          Withdraw
        </button>
      </div>
      {!authority ? (
        <p className={a.fine}>
          Viewing {viewer.slice(0, 4)}…{viewer.slice(-4)}. Deposit, withdraw and every order are simulated first; connect this wallet when it is time to sign.
        </p>
      ) : null}

      <div className={a.plays}>
        <h3>
          Neutralize plays <span>{plans.length + chain.length || ""}</span>
        </h3>
        {!plans.length && !chain.length ? (
          <p className={a.fine}>None armed. Use Neutralize on a position to cut, shield or hedge it around the next release.</p>
        ) : null}
        {chain.map((p) => (
          <div key={p.address} className={a.play}>
            <span>Timeout (on-chain)</span>
            <span className={a.phase} data-phase={p.phase.phase}>
              {phaseText(p.phase)}
            </span>
          </div>
        ))}
        {dueSoon ? <p className={a.fine}>Brace&apos;s keeper executes due steps; nothing to sign.</p> : null}
        {plans.length && authority ? <ArmedPlays authority={authority} /> : null}
      </div>
    </div>
  );
}

function phaseText(p: ChainPlay["phase"]): string {
  const when = (s?: string) => (s ? new Date(Number(s) * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
  switch (p.phase) {
    case "waiting-cut":
      return `Cuts from ${when(p.opensAt)}`;
    case "cut-due":
      return `Cutting now, until ${when(p.closesAt)}`;
    case "waiting-restore":
      return `Restores from ${when(p.opensAt)}`;
    case "restore-due":
      return `Restoring now, until ${when(p.closesAt)}`;
    case "done":
      return "Done";
    default:
      return "Expired";
  }
}

/** On-chain Timeout plays (brace-timeout program), refreshed each minute. */
function useChainPlays(owner: string | null): ChainPlay[] {
  const [plays, setPlays] = useState<ChainPlay[]>([]);
  useEffect(() => {
    if (!owner) return;
    let alive = true;
    const load = () =>
      fetch(`/api/timeout/plays?owner=${owner}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { plays?: ChainPlay[] } | null) => {
          if (alive && j?.plays) setPlays(j.plays.filter((p) => p.phase.phase !== "done" && p.phase.phase !== "expired"));
        })
        .catch(() => undefined);
    void load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [owner]);
  return owner ? plays : [];
}
