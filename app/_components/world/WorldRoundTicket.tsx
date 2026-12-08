"use client";

import { useMemo } from "react";
import { WINDOW_LABEL, type RoundWindow, type UpDownRound } from "@/lib/world/updown";
import { useWorldCoverPanel, WorldCoverAction, WorldCoverDetails } from "./WorldCover";
import type { WorldCoverArgs } from "./useWorldCover";
import s from "./rounds.module.css";

/**
 * The Up/Down ticket: quote, order, sign and land through World. Its own
 * module so the rounds card ships without the quote and wallet code; the card
 * loads it on the first pick (and preloads it when the pointer reaches Up or
 * Down).
 */
const PAYOUTS = [10, 25, 50, 100] as const;

export function Ticket({ r, up, payout, setPayout, onClose }: { r: UpDownRound; up: boolean; payout: number; setPayout: (n: number) => void; onClose: () => void }) {
  const args: WorldCoverArgs = useMemo(
    () => ({ kind: "updown", eventId: `world-${r.asset.toLowerCase()}-${r.windowMin}`, side: up ? "long" : "short", symbol: r.asset, market: r.ticker, payoutUsd: payout, slippageBps: 100 }),
    [r.asset, r.windowMin, r.ticker, up, payout],
  );
  const p = useWorldCoverPanel(args);
  return (
    <div className={s.ticket} data-testid="world-ticket">
      <div className={s.ticketHead}>
        <strong className="small">
          Buy {up ? "Up" : "Down"} · {r.asset} {WINDOW_LABEL[r.windowMin as RoundWindow] ?? `${r.windowMin} min`}
        </strong>
        <div className="seg" role="group" aria-label="Payout if it wins">
          {PAYOUTS.map((v) => (
            <button key={v} type="button" aria-pressed={payout === v} onClick={() => setPayout(v)}>
              Win ${v}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close the World ticket">
          ✕
        </button>
      </div>
      <WorldCoverDetails p={p} />
      <div className="row wrap">
        <WorldCoverAction p={p} demo={false} authority={null} label={`Buy ${up ? "Up" : "Down"}`} />
      </div>
    </div>
  );
}
