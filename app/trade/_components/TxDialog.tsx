"use client";

import { useEffect, useRef } from "react";
import { SignerGate, useSigner } from "../../_components/trade/SignerGate";
import { TxReview } from "../../_components/trade/TxReview";
import { useLeg } from "../../_components/trade/useLeg";
import type { TxIntent } from "./context";
import d from "./dialog.module.css";

/**
 * Simulate → review → sign. The transaction is built and simulated on the
 * server the moment this opens; the wallet is only asked to sign once the
 * simulation passed and the trader has read what it does.
 */
export function TxDialog({ intent, onClose, onDone }: { intent: TxIntent; onClose: () => void; onDone: () => void }) {
  const leg = useLeg(() => onDone());
  const ref = useRef<HTMLDialogElement>(null);
  const { review, reset } = leg;
  const signer = useSigner(intent.req.authority);
  const blocked = leg.state.phase === "review" && signer.state !== "ready" ? "Connect the account's wallet to sign." : null;

  useEffect(() => {
    ref.current?.showModal();
    void review(intent.req);
    return () => reset();
  }, [intent, review, reset]);

  const busy = leg.state.phase === "signing";
  const build = leg.state.phase === "review" || leg.state.phase === "signing" || leg.state.phase === "done" ? leg.state.build : leg.state.phase === "error" ? leg.state.build : null;

  return (
    <dialog
      ref={ref}
      className={d.dialog}
      onCancel={(e) => {
        if (busy) e.preventDefault();
        else onClose();
      }}
      aria-labelledby="tx-title"
    >
      <header className={d.head}>
        <h2 id="tx-title">{intent.title}</h2>
        <button type="button" className={d.x} onClick={onClose} disabled={busy} aria-label="Close">
          ×
        </button>
      </header>
      <TxReview
        state={leg.state}
        onSign={() => void leg.sign()}
        onCancel={onClose}
        onRetry={() => void review(intent.req)}
        signLabel={intent.signLabel ?? "Sign in wallet"}
        blocked={blocked}
      />
      {blocked ? <SignerGate owner={intent.req.authority} action="sign this" /> : null}
      {build?.notes?.length ? (
        <ul className={d.notes}>
          {build.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
      {leg.state.phase === "done" ? (
        <button type="button" className={d.done} onClick={onClose}>
          Done
        </button>
      ) : null}
    </dialog>
  );
}
