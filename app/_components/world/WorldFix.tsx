"use client";

import { useMemo, useState } from "react";
import { updownAsset, worldEventFor } from "@/lib/world/events";
import { useWorldCoverPanel, WorldCoverAction, WorldCoverDetails } from "./WorldCover";
import type { WorldCoverArgs } from "./useWorldCover";

/**
 * "Fix my odds", option (c): keep the leverage and buy cover on World instead.
 * A Fed release offers the bracket that hurts this side (Hedge); a release on
 * SOL, BTC, ETH, XRP or HYPE offers that hour's Down round (Up for a short)
 * as a Floor. Sized to pay back the margin at risk, capped at World's depth.
 * Mounted only while the Fix panel is open, so the 5 s re-quote runs only then.
 *
 * `side` is the side of the position the order leaves (net, in cross), not the
 * order's own side. The payout follows the margin only when the margin
 * moves more than 5% from the one it was last set from (then rounded to two
 * significant figures): a market order's notional follows every mark tick,
 * and each new payout would re-quote and switch Buy off.
 */
const roundPayout = (usd: number) => {
  if (!(usd >= 1)) return 1;
  const step = 10 ** Math.max(0, Math.floor(Math.log10(usd)) - 1);
  return Math.max(1, Math.round(usd / step) * step);
};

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
  const margin = Number.isFinite(marginUsd) && marginUsd > 0 ? marginUsd : 0;
  const [base, setBase] = useState(margin);
  // Adjusting state from props during render (React's documented pattern). The band is on the raw
  // margin, so rounding steps (up to 10% just above a power of ten) cannot make the payout flap.
  if (Math.abs(margin - base) > base * 0.05) setBase(margin);
  const payoutUsd = roundPayout(base);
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
