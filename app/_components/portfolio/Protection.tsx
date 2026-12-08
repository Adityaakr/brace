"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { usePlans } from "../trade/usePlans";
import { playStep, type PlayPhaseJson } from "./figures";
import { useLive } from "./live";

// The plan runner (prompts when a scheduled leg falls due) loads only when this browser holds a plan.
const ArmedPlays = dynamic(() => import("../trade/ArmedPlays").then((m) => m.ArmedPlays), { ssr: false });

interface ChainPlay {
  address: string;
  account: { side: "long" | "short"; windowStart: string; windowEnd: string };
  phase: PlayPhaseJson;
}

type Load = { s: "loading" } | { s: "ok"; network: string; plays: ChainPlay[] } | { s: "failed"; last: { network: string; plays: ChainPlay[] } | null };

const POLL_MS = 60_000;

function explorer(address: string, network: string): string {
  return `https://explorer.solana.com/address/${address}${network === "devnet" ? "?cluster=devnet" : ""}`;
}

/**
 * Protection already armed on this wallet: Timeout plays on chain (the
 * keeper cuts and restores inside the bounds the trader signed) and plays
 * armed in this browser. Renders nothing when there are none. A failed
 * chain read keeps the last list and says so, with a retry.
 */
export function Protection() {
  const { owner, readOnly, pending } = useLive();
  const plans = usePlans().filter((p) => p.authority === owner);
  const [load, setLoad] = useState<Load>({ s: "loading" });

  const read = useCallback(async () => {
    try {
      const r = await fetch(`/api/timeout/plays?owner=${encodeURIComponent(owner)}`, { cache: "no-store" });
      const j = (await r.json()) as { network?: string; plays?: ChainPlay[] };
      if (!r.ok || !Array.isArray(j.plays)) throw new Error(String(r.status));
      setLoad({ s: "ok", network: j.network ?? "mainnet", plays: j.plays });
    } catch {
      setLoad((cur) => ({ s: "failed", last: cur.s === "ok" ? { network: cur.network, plays: cur.plays } : cur.s === "failed" ? cur.last : null }));
    }
  }, [owner]);

  useEffect(() => {
    // setState runs after the fetch resolves, not synchronously in the effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void read();
    const t = setInterval(() => document.visibilityState === "visible" && void read(), POLL_MS);
    return () => clearInterval(t);
  }, [read]);
  // A transaction just confirmed (an arm, a cut): read the plays again once Phoenix has it.
  const shown = pending?.state === "shown";
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => void read(), 0);
    return () => clearTimeout(t);
  }, [shown, read]);

  const list = load.s === "ok" ? load : load.s === "failed" ? load.last : null;
  const live = (list?.plays ?? []).filter((p) => p.phase.phase !== "done" && p.phase.phase !== "expired");
  if (!live.length && !plans.length && load.s !== "failed") return null;
  return (
    <div className="box-body" data-testid="protection">
      <p className="kicker" style={{ margin: "0 0 6px" }}>
        Protection armed
      </p>
      {load.s === "failed" ? (
        <p className="tiny faint" role="status" data-testid="protection-failed">
          Could not check this wallet&apos;s Timeout plays on Solana{load.last ? "; showing the last list read" : ""}.{" "}
          <button type="button" className="link tiny" style={{ padding: 0, border: 0, background: "none", cursor: "pointer" }} onClick={() => void read()}>
            Retry
          </button>
        </p>
      ) : null}
      {live.length ? (
        <ul style={{ display: "grid", gap: 6, margin: 0, padding: 0, listStyle: "none" }}>
          {live.map((p) => (
            <li key={p.address} className="small" style={{ display: "flex", flexWrap: "wrap", gap: "4px 10px", alignItems: "baseline" }} data-testid="timeout-play">
              <strong>Timeout</strong>
              <span className="muted">
                {p.account.side} position · {playStep(p.phase)}
              </span>
              {list && list.network !== "mainnet" ? <span className="tag">{list.network}</span> : null}
              <a className="link tiny" href={explorer(p.address, list?.network ?? "mainnet")} target="_blank" rel="noreferrer">
                play account ↗
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      {plans.length && !readOnly ? <ArmedPlays authority={owner} /> : null}
    </div>
  );
}
