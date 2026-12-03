"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { explorerTx } from "@/lib/trade/client";
import { boundRestore, nextLeg, nextWake, planComplete, updateLeg, type Plan, type PlanLeg } from "@/lib/trade/plans";
import type { BuildRequest } from "@/lib/trade/types";
import { useWallet } from "@/lib/wallet/store";
import { fmtEt } from "../../_lib/format";
import { TxReview } from "./TxReview";
import { removePlan, upsertPlan, usePlans } from "./usePlans";
import { useLeg } from "./useLeg";
import s from "./ticket.module.css";

function requestFor(plan: Plan, l: PlanLeg): BuildRequest | null {
  if (l.order) {
    return {
      action: "order",
      authority: plan.authority,
      symbol: plan.symbol,
      subaccountIndex: plan.subaccountIndex,
      side: l.order.side,
      size: l.order.size,
      reduceOnly: l.order.reduceOnly,
      slippageBps: plan.slippageBps,
    };
  }
  if (l.amount !== undefined) {
    return l.kind === "shield"
      ? { action: "transfer", authority: plan.authority, fromSubaccount: 0, toSubaccount: plan.subaccountIndex, amount: l.amount }
      : { action: "transfer", authority: plan.authority, fromSubaccount: plan.subaccountIndex, toSubaccount: 0, amount: l.amount };
  }
  return null;
}

/** Wakes exactly when the next armed leg falls due (no polling loop). */
function useWakeClock(plans: Plan[]): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const wake = nextWake(plans, Date.now());
    if (wake === null) return;
    const id = setTimeout(() => setNow(Date.now()), Math.max(250, Math.min(wake - Date.now() + 50, 2 ** 31 - 1)));
    return () => clearTimeout(id);
  }, [plans, now]);
  useEffect(() => {
    const onVis = () => document.visibilityState === "visible" && setNow(Date.now());
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  return now;
}

/**
 * Armed plays for one wallet. When a leg falls due it raises a banner (and a
 * system notification if the tab is in the background) asking the owner's
 * wallet to sign that step.
 */
export function ArmedPlays({ authority, address }: { authority: string; address?: string }) {
  const all = usePlans();
  const mine = useMemo(() => all.filter((p) => p.authority === authority), [all, authority]);
  const now = useWakeClock(mine);
  if (!mine.length) return null;
  return (
    <section className={`card ${s.armed}`} aria-labelledby="armed-h">
      <div className="section-head">
        <h2 id="armed-h" className="h2">
          Armed plays
        </h2>
        <span className="tiny faint">Stored in this browser{address ? "" : ""}</span>
      </div>
      <ul className={s.planList}>
        {mine.map((p) => (
          <PlanRow key={p.id} plan={p} now={now} />
        ))}
      </ul>
    </section>
  );
}

function PlanRow({ plan, now }: { plan: Plan; now: number }) {
  const wallet = useWallet();
  const next = nextLeg(plan, now);
  const done = planComplete(plan);
  const notified = useRef<string | null>(null);
  const leg = useLeg((req, build, status) => {
    if (!next) return;
    let p = updateLeg(plan, next.leg.id, { status: "done", signature: status.signature, doneAt: Date.now(), error: undefined });
    if (next.leg.kind === "cut" && build.fill) p = boundRestore(p, build.fill.filled);
    upsertPlan(p);
  });

  const due = next?.readiness.due === true;
  useEffect(() => {
    if (!due || !next || notified.current === next.leg.id) return;
    notified.current = next.leg.id;
    try {
      if (document.visibilityState !== "visible" && typeof Notification !== "undefined" && Notification.permission === "granted") {
        new Notification(`Brace: ${next.leg.label}`, { body: `${plan.symbol} · ${plan.eventTitle}. Open Brace to sign.`, tag: next.leg.id });
      }
    } catch {
      /* notifications unsupported */
    }
  }, [due, next, plan]);

  const canSign = wallet.status === "connected" && wallet.address === plan.authority;
  return (
    <li className={s.plan} data-due={due ? "" : undefined}>
      <div className={s.planHead}>
        <strong>
          {plan.play === "timeout" ? "Timeout" : plan.play === "shield" ? "Shield" : plan.play} · {plan.symbol}
        </strong>
        <span className="tiny faint">{plan.eventTitle}</span>
      </div>
      <ol className={s.legs}>
        {plan.legs.map((l) => (
          <li key={l.id} data-status={l.status}>
            <span className={s.legDot} aria-hidden="true" />
            <span>{l.label}</span>
            <span className="tiny faint num">
              {l.status === "done" && l.signature ? (
                <a className="link" href={explorerTx(l.signature)} target="_blank" rel="noreferrer">
                  done
                </a>
              ) : l.trigger.kind === "clock" ? (
                `${fmtEt(new Date(l.trigger.at).toISOString())} ET`
              ) : (
                l.status
              )}
            </span>
          </li>
        ))}
      </ol>
      {done ? (
        <div className="row wrap">
          <span className={s.good}>All steps done.</span>
          <button className="btn btn-sm btn-ghost" type="button" onClick={() => removePlan(plan.id)}>
            Clear
          </button>
        </div>
      ) : next && leg.state.phase === "idle" ? (
        <div className="row wrap">
          {due ? (
            canSign ? (
              <button
                className="btn btn-primary"
                type="button"
                onClick={() => {
                  const r = requestFor(plan, next.leg);
                  if (r) void leg.review(r);
                }}
              >
                Review &amp; sign: {next.leg.label}
              </button>
            ) : (
              <span className="small" role="alert">
                {next.leg.label} is due. Connect the owner wallet to sign it.
              </span>
            )
          ) : (
            <span className="small muted">{!next.readiness.due ? next.readiness.reason : ""}</span>
          )}
          {!due && canSign ? (
            <button
              className="btn btn-sm"
              type="button"
              onClick={() => {
                const r = requestFor(plan, next.leg);
                if (r) void leg.review(r);
              }}
            >
              Do it now
            </button>
          ) : null}
          <button
            className="btn btn-sm btn-ghost"
            type="button"
            onClick={() => upsertPlan(updateLeg(plan, next.leg.id, { status: "skipped" }))}
          >
            Skip step
          </button>
          <button className="btn btn-sm btn-ghost" type="button" onClick={() => removePlan(plan.id)}>
            Cancel play
          </button>
        </div>
      ) : null}
      <TxReview
        state={leg.state}
        onSign={() => void leg.sign()}
        onCancel={leg.reset}
        onRetry={() => {
          const r = leg.state.phase !== "idle" ? leg.state.req : null;
          if (r) void leg.review(r);
        }}
      />
    </li>
  );
}
