"use client";

import { useMemo } from "react";
import { updownAsset, worldEventFor } from "@/lib/world/events";
import { useWorldCoverPanel, WorldCoverAction, WorldCoverDetails } from "./WorldCover";
import type { WorldCoverArgs } from "./useWorldCover";

/**
 * "Fix my odds", option (c): keep the leverage and buy cover on World instead.
 * A Fed release offers the bracket that hurts this side (Hedge); a release on
 * SOL, BTC, ETH, XRP or HYPE offers that hour's Down round (Up for a short)
 * as a Floor. Sized to pay back the margin at risk, capped at World's depth.
 * Mounted only while the Fix panel is open, so the 5 s re-quote runs only then.
 */
export function WorldFix({
  eventId,
  symbol,
  side,
  marginUsd,
  className,
}: {
  eventId: string;
  symbol: string;
  side: "long" | "short";
  marginUsd: number;
  className?: string;
}) {
  const kind = worldEventFor(eventId) ? "hedge" : updownAsset(symbol) ? "floor" : null;
  const payoutUsd = Math.max(1, Math.round(marginUsd));
  const args: WorldCoverArgs | null = useMemo(() => (kind ? { kind, eventId, side, symbol, payoutUsd, slippageBps: 100 } : null), [kind, eventId, side, symbol, payoutUsd]);
  const p = useWorldCoverPanel(args);
  if (!kind) return <p className={className}>Hedge on World: World has no market on this release or for {symbol}.</p>;
  return (
    <div className="stack" style={{ "--gap": "8px" } as React.CSSProperties} data-testid="world-fix">
      <p className={className} style={{ margin: 0 }}>
        Or keep the leverage and {kind === "hedge" ? "hedge the decision" : "floor the release hour"} on World, sized to the ${payoutUsd.toLocaleString("en-US")} margin at risk:
      </p>
      <WorldCoverDetails p={p} />
      <div className="row wrap">
        <WorldCoverAction p={p} demo={false} authority={null} label={kind === "hedge" ? "Hedge on World" : "Floor on World"} />
      </div>
    </div>
  );
}
