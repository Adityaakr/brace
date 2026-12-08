"use client";

import { explorerTx } from "@/lib/trade/client";
import { braceNetwork } from "@/lib/wallet/network";
import { SignerRecovery } from "./SignerRecovery";
import type { LegState } from "./useLeg";
import s from "./ticket.module.css";

function usd(n: number) {
  return n < 0.01 && n > 0 ? "<$0.01" : `$${n.toFixed(2)}`;
}

/**
 * What the wallet is about to sign, after simulation: the action in words,
 * expected fill vs the slippage cap, every fee, compute used, and the raw
 * program logs on demand. Sign is only enabled when the simulation passed.
 */
export function TxReview({
  state,
  onSign,
  onCancel,
  onRetry,
  signLabel = "Sign in wallet",
  blocked = null,
}: {
  state: LegState;
  onSign: () => void;
  onCancel: () => void;
  onRetry: () => void;
  signLabel?: string;
  /** Why signing is not possible yet (e.g. the owner's wallet is not connected); the review still shows. */
  blocked?: string | null;
}) {
  if (state.phase === "idle") return null;
  if (state.phase === "building") {
    return (
      <div className={`${s.review} ${s.pulse}`} role="status" aria-live="polite">
        <span className={s.spinner} aria-hidden="true" />
        Building and simulating against {braceNetwork().short.toLowerCase()}…
      </div>
    );
  }
  if (state.phase === "error" && !state.build) {
    return (
      <div className={s.review} role="alert">
        <p className={s.bad}>{state.message}</p>
        <div className="row wrap">
          <button className="btn btn-sm" type="button" onClick={onRetry}>
            Try again
          </button>
          <button className="btn btn-sm btn-ghost" type="button" onClick={onCancel}>
            Close
          </button>
        </div>
      </div>
    );
  }
  const build = state.phase === "error" ? state.build! : state.build;
  const sim = build.simulation;
  const network = build.fees.networkLamports / 1e9;
  return (
    <div className={s.review} aria-live="polite">
      <div className={s.reviewHead}>
        <span className="eyebrow">Simulated on {braceNetwork().short.toLowerCase()}</span>
        <span className="chip" data-band={sim.ok ? "calm" : "critical"}>
          {sim.ok ? "Simulation passed" : "Simulation failed"}
        </span>
      </div>
      <p className={s.summary}>{build.summary}</p>
      <dl className={s.reviewGrid}>
        {build.fill ? (
          <>
            <div>
              <dt>Expected fill</dt>
              <dd className="num">{Number.isFinite(build.fill.avgPrice) ? build.fill.avgPrice.toPrecision(6) : "—"}</dd>
            </div>
            <div>
              <dt>Worst accepted</dt>
              <dd className="num">{build.fill.limitPrice.toPrecision(6)}</dd>
            </div>
          </>
        ) : null}
        <div>
          <dt>Exchange fee</dt>
          <dd className="num">{usd(build.fees.exchange)}</dd>
        </div>
        <div>
          <dt>Builder fee</dt>
          <dd className="num">{build.flight.routed ? usd(build.fees.builder) : "none"}</dd>
        </div>
        <div>
          <dt>Network fee</dt>
          <dd className="num">{network.toFixed(6)} SOL</dd>
        </div>
        <div>
          <dt>Compute</dt>
          <dd className="num">{sim.unitsConsumed?.toLocaleString("en-US") ?? "—"} CU</dd>
        </div>
      </dl>
      {!sim.ok ? <p className={s.bad}>{sim.error}</p> : null}
      {build.fill && !build.fill.complete ? (
        <p className={s.warn}>The visible book does not fill the whole size inside your cap. Raise the cap or cut less.</p>
      ) : null}
      {state.phase === "error" ? (
        <p className={s.bad} role="alert" data-testid="sign-error" data-code={state.code}>
          {state.message}
        </p>
      ) : null}
      {state.phase === "error" ? <SignerRecovery code={state.code} /> : null}
      <details className={s.logs}>
        <summary className="tiny">Program logs ({sim.logs.length})</summary>
        {sim.rawError ? <p className="tiny num">{sim.rawError}</p> : null}
        <pre className="num">{sim.logs.join("\n")}</pre>
        <p className="tiny faint">
          Built in {build.metrics.buildMs} ms · {build.metrics.rpcCalls} RPC + {build.metrics.phoenixCalls} Phoenix calls
        </p>
      </details>

      {state.phase === "done" ? (
        <p className={s.good} role="status">
          {state.status.state === "confirmed" ? "Confirmed on Solana." : "Sent by your wallet."}{" "}
          <a className="link" href={explorerTx(state.status.signature)} target="_blank" rel="noreferrer">
            View transaction
          </a>
        </p>
      ) : (
        <div className={s.actions}>
          <button
            className="btn btn-primary"
            type="button"
            onClick={state.phase === "error" ? onRetry : onSign}
            disabled={!sim.ok || state.phase === "signing" || (Boolean(blocked) && state.phase !== "error")}
            title={blocked ?? undefined}
          >
            {state.phase === "signing" ? "Waiting for wallet…" : state.phase === "error" ? "Review again" : blocked ? "Connect the wallet to sign" : signLabel}
          </button>
          <button className="btn btn-ghost" type="button" onClick={onCancel} disabled={state.phase === "signing"}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
