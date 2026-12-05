"use client";

import { useState } from "react";
import { explorerTx } from "@/lib/trade/client";
import type { BuildRequest } from "@/lib/trade/types";
import { useWallet } from "@/lib/wallet/store";
import { fmtEt, fmtLev, fmtPrice, shortAddr } from "../../_lib/format";
import { TxReview } from "./TxReview";
import { useLeg } from "./useLeg";
import { WalletMenu } from "./WalletMenu";
import { restorePlan, type CurrentPosition, type RestoreView } from "./restore";
import r from "./restore.module.css";

export type { CurrentPosition, RestoreView } from "./restore";

const fmtSize = (n: number) => (n >= 100 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n.toPrecision(3));

/**
 * The page the one-tap restore link opens: the size Timeout cut, prefilled as
 * a Phoenix order with the slippage cap the trader chose. It simulates first,
 * then the trader signs in their wallet. Brace never signs or sends it.
 */
export function RestoreTicket({
  reminder: v,
  token,
  now,
  current,
  restored,
  notice,
}: {
  reminder: RestoreView;
  token: string;
  now: number;
  current: CurrentPosition | null;
  restored: { signature: string; at: number } | null;
  notice: "confirmed" | "cancelled" | null;
}) {
  const wallet = useWallet();
  const [done, setDone] = useState(restored);
  const plan = restorePlan(v, current);
  const leg = useLeg((_req, _build, status) => {
    setDone({ signature: status.signature, at: Date.now() });
    void fetch(`/api/timeout/remind?id=${encodeURIComponent(v.id)}&t=${encodeURIComponent(token)}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ signature: status.signature }),
    }).catch(() => {});
  });
  const req: BuildRequest = {
    action: "order",
    authority: v.wallet,
    symbol: v.symbol,
    subaccountIndex: v.subaccountIndex,
    side: v.side === "long" ? "buy" : "sell",
    size: plan.size,
    reduceOnly: false,
    slippageBps: v.slippageBps,
  };
  const owner = wallet.status === "connected" && wallet.address === v.wallet;
  const early = now < v.restoreAt;
  const when = fmtEt(new Date(v.restoreAt).toISOString());
  const after = current && current.side === v.side ? current.size + plan.size : plan.size;

  return (
    <section className={`card card-pad ${r.card}`} aria-labelledby="restore-h" data-testid="restore-ticket">
      <header className={r.head}>
        <span className="eyebrow">Timeout · restore</span>
        <h1 id="restore-h" className="h2">
          Restore your {v.symbol} {v.side}
        </h1>
        <p className="muted">
          Timeout cut {fmtSize(v.cutSize)} {v.symbol} before {v.eventTitle}.{" "}
          {early ? (
            <>
              The window closes at <span className="num">{when}</span> ET; restoring before then puts the size back into the move.
            </>
          ) : (
            <>The {v.eventShort} window has closed. This buys it back with your slippage cap; you review and sign.</>
          )}
        </p>
      </header>

      {notice === "confirmed" ? (
        <p className={r.note} data-tone="ok" role="status">
          Email confirmed. The link will arrive at <span className="num">{when}</span> ET.
        </p>
      ) : notice === "cancelled" ? (
        <p className={r.note} role="status">
          Reminder cancelled; nothing will be sent. You can still restore here.
        </p>
      ) : null}

      <dl className={r.facts}>
        <div>
          <dt>Before the cut</dt>
          <dd className="num">
            {fmtSize(v.originalSize)} {v.symbol}
          </dd>
        </div>
        <div>
          <dt>Now</dt>
          <dd className="num">
            {current ? `${fmtSize(current.size)} ${v.symbol}` : "—"}
            {current && current.size > 0 ? <small>{fmtLev(current.leverage)} at {fmtPrice(current.markPrice)}</small> : null}
          </dd>
        </div>
        <div>
          <dt>Restore</dt>
          <dd className="num">
            {v.side === "long" ? "Buy" : "Sell"} {fmtSize(plan.size)} {v.symbol}
            <small>cap {(v.slippageBps / 100).toFixed(2)}% · {fmtSize(after)} after</small>
          </dd>
        </div>
      </dl>

      {plan.note ? (
        <p className={r.note} data-tone={plan.tone ?? undefined}>
          {plan.note}
        </p>
      ) : null}

      {done ? (
        <p className={r.note} data-tone="ok" role="status">
          Restored.{" "}
          <a className="link" href={explorerTx(done.signature)} target="_blank" rel="noreferrer">
            See the transaction
          </a>
        </p>
      ) : plan.blocked ? null : (
        <>
          <TxReview
            state={leg.state}
            onSign={() => void leg.sign()}
            onCancel={leg.reset}
            onRetry={() => void leg.review(req)}
            signLabel="Sign the restore"
            blocked={owner ? null : "Connect the wallet that owns this book to sign."}
          />
          {leg.state.phase === "idle" ? (
            <div className={r.cta}>
              {owner ? (
                <button className="btn btn-primary" type="button" onClick={() => void leg.review(req)}>
                  Review the restore
                </button>
              ) : wallet.status === "connected" ? (
                <span className="small" role="alert">
                  <span className="num">{shortAddr(wallet.address ?? "")}</span> doesn&apos;t own this book. Switch to{" "}
                  <span className="num">{shortAddr(v.wallet)}</span>.
                </span>
              ) : (
                <WalletMenu label="Connect wallet to restore" />
              )}
              <span className="tiny faint">Skip it and your position stays at its lower size.</span>
            </div>
          ) : null}
        </>
      )}

      <p className="tiny faint">
        The cut:{" "}
        <a className="link" href={explorerTx(v.cutSignature)} target="_blank" rel="noreferrer">
          {shortAddr(v.cutSignature)}
        </a>
        {v.channel && !done ? (
          <>
            {" "}
            ·{" "}
            <a className="link" href={`/api/timeout/remind?id=${encodeURIComponent(v.id)}&do=cancel&t=${encodeURIComponent(token)}`}>
              Cancel the reminder
            </a>
          </>
        ) : null}
      </p>
    </section>
  );
}
