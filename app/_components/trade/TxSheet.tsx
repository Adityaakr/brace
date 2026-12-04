"use client";

import { useEffect, useRef } from "react";
import type { BuildRequest, BuildResult } from "@/lib/trade/types";
import { SignerGate, useSigner } from "./SignerGate";
import { TxReview } from "./TxReview";
import { useLeg, type DoneStatus } from "./useLeg";
import s from "./sheet.module.css";

export interface TxIntent {
  req: BuildRequest;
  /** Dialog title, e.g. "Close SOL long". */
  title: string;
  /** Button label on the review step. */
  signLabel?: string;
}

/**
 * Simulate → review → sign, as a modal anywhere outside the terminal. The
 * transaction is built and simulated on mainnet the moment it opens; the
 * review shows even before the owner's wallet is connected (so a trader can
 * see exactly what Close would do), and signing waits for that wallet.
 */
export function TxSheet({ intent, onClose, onDone }: { intent: TxIntent; onClose: () => void; onDone?: (req: BuildRequest, build: BuildResult, status: DoneStatus) => void }) {
  const leg = useLeg(onDone);
  const ref = useRef<HTMLDialogElement>(null);
  const { review, reset } = leg;
  const owner = intent.req.authority;
  const signer = useSigner(owner);

  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
    void review(intent.req);
    return () => reset();
  }, [intent, review, reset]);

  const busy = leg.state.phase === "signing";
  const build = leg.state.phase === "review" || leg.state.phase === "signing" || leg.state.phase === "done" ? leg.state.build : leg.state.phase === "error" ? leg.state.build : null;
  const blocked = signer.state === "ready" ? null : "Connect the account's wallet to sign.";

  return (
    <dialog
      ref={ref}
      className={s.sheet}
      onCancel={(e) => {
        if (busy) e.preventDefault();
        else onClose();
      }}
      aria-labelledby="txs-title"
      data-testid="tx-sheet"
    >
      <header className={s.head}>
        <h2 id="txs-title">{intent.title}</h2>
        <button type="button" className={s.x} onClick={onClose} disabled={busy} aria-label="Close">
          ×
        </button>
      </header>
      <div className={s.body}>
        <TxReview
          state={leg.state}
          onSign={() => void leg.sign()}
          onCancel={onClose}
          onRetry={() => void review(intent.req)}
          signLabel={intent.signLabel ?? "Sign in wallet"}
          blocked={leg.state.phase === "review" ? blocked : null}
        />
        {leg.state.phase === "review" && blocked ? <SignerGate owner={owner} action="sign this" /> : null}
        {build?.notes?.length ? (
          <ul className={s.notes}>
            {build.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        ) : null}
        {leg.state.phase === "done" ? (
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        ) : null}
      </div>
    </dialog>
  );
}
