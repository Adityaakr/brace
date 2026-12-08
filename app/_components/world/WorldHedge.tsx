"use client";

import { useMemo, useState } from "react";
import { useWorldCoverPanel, WorldCoverAction, WorldCoverDetails } from "./WorldCover";
import type { WorldCoverArgs } from "./useWorldCover";
import w from "./cover.module.css";

const PAYOUTS = [25, 100, 500] as const;

/**
 * The event page's Hedge section: everything needed to cover a Phoenix
 * position through this decision on World, in one place. Say which way the
 * book leans and how much it should pay back; Brace picks the bracket that
 * pays when the decision hurts that side, quotes it live, checks the region,
 * and the buy is signed in the trader's own wallet. Same quote, residence
 * check and order flow as the ticket's Fix my odds.
 */
export function WorldHedge({ eventId }: { eventId: string }) {
  const [side, setSide] = useState<"long" | "short">("long");
  const [payoutUsd, setPayout] = useState<number>(100);
  const args: WorldCoverArgs = useMemo(() => ({ kind: "hedge", eventId, side, payoutUsd, slippageBps: 100 }), [eventId, side, payoutUsd]);
  const p = useWorldCoverPanel(args);
  return (
    <section className={w.hedge} aria-labelledby={`hedge-${eventId}`} data-testid="world-hedge">
      <header className={w.hedgeHead}>
        <h3 id={`hedge-${eventId}`}>Hedge your book through it</h3>
        <p>Pick the side you hold on Phoenix and what the hedge should pay. Brace picks the bracket that pays when the decision goes against you.</p>
      </header>
      <div className={w.hedgeControls}>
        <div className={w.seg} role="radiogroup" aria-label="Your position">
          {(["long", "short"] as const).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={side === s} onClick={() => setSide(s)}>
              I&apos;m {s}
            </button>
          ))}
        </div>
        <div className={w.seg} role="radiogroup" aria-label="Pays back">
          {PAYOUTS.map((u) => (
            <button key={u} type="button" role="radio" aria-checked={payoutUsd === u} onClick={() => setPayout(u)}>
              Pays ${u}
            </button>
          ))}
        </div>
      </div>
      <WorldCoverDetails p={p} />
      <div className="row wrap">
        <WorldCoverAction p={p} demo={false} authority={null} label="Hedge on World" />
      </div>
    </section>
  );
}
