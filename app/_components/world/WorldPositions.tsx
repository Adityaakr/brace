"use client";

import { useCallback, useEffect, useState } from "react";
import { WORLD_FILLED_EVENT } from "@/lib/world/browser";
import { usd } from "@/lib/world/hedge";
import type { WorldPosition } from "@/lib/world/types";
import { SourceBadge } from "../SourceBadge";

// Inline layout instead of a CSS module: the portfolio route loads no extra stylesheet for a list most wallets never show.
const ROW: React.CSSProperties = { display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto auto", gap: "4px 14px", alignItems: "baseline", padding: "10px 0", borderTop: "1px solid var(--line)", fontSize: 14 };
const LIST: React.CSSProperties = { display: "grid", margin: 0, padding: 0, listStyle: "none" };

type Load =
  | { s: "loading" }
  | { s: "ok"; positions: WorldPosition[] }
  | { s: "off"; reason: string };

/**
 * A wallet's World outcome positions (hedges and floors bought from the
 * ticket, or anywhere else), next to its Phoenix perps. Read through Brace's
 * /api/world/positions; refreshes itself after a World fill on this page.
 * Renders nothing when World answers with no positions, so a Phoenix-only
 * wallet sees no empty box.
 */
export function WorldPositions({ address }: { address: string }) {
  const [load, setLoad] = useState<Load>({ s: "loading" });
  const fetchNow = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const r = await fetch(`/api/world/positions?wallet=${encodeURIComponent(address)}`, { cache: "no-store", signal });
        const j = (await r.json().catch(() => ({}))) as { positions?: WorldPosition[]; error?: string; code?: string };
        if (signal?.aborted) return;
        if (r.ok && j.positions) setLoad({ s: "ok", positions: j.positions });
        else setLoad({ s: "off", reason: j.code === "unavailable" ? "World positions are off on this deployment: no World API key is set." : (j.error ?? "World is not answering right now.") });
      } catch {
        if (!signal?.aborted) setLoad({ s: "off", reason: "World is not answering right now." });
      }
    },
    [address],
  );

  useEffect(() => {
    const ac = new AbortController();
    // setState runs after the fetch resolves, not synchronously in the effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchNow(ac.signal);
    // World's indexer lags the chain by a few seconds: read again shortly after a fill.
    const onFill = () => setTimeout(() => void fetchNow(), 4_000);
    window.addEventListener(WORLD_FILLED_EVENT, onFill);
    return () => {
      ac.abort();
      window.removeEventListener(WORLD_FILLED_EVENT, onFill);
    };
  }, [fetchNow]);

  if (load.s === "loading") return null;
  if (load.s === "ok" && load.positions.length === 0) return null;
  return (
    <div className="box-body" data-testid="world-positions">
      <p className="kicker" style={{ margin: "0 0 6px" }}>
        <SourceBadge source="world" label="World" /> positions, settled on Solana
      </p>
      {load.s === "off" ? (
        <p className="tiny faint">{load.reason}</p>
      ) : (
        <ul style={LIST}>
          {load.positions.map((p, i) => (
            <li key={p.marketTicker + p.outcome} style={i ? ROW : { ...ROW, borderTop: 0 }}>
              <a className="link" style={{ minWidth: 0, overflowWrap: "anywhere" }} href={p.url} target="_blank" rel="noreferrer">
                {p.title || p.marketTicker} <span className="tiny faint">{p.outcome.toUpperCase()}</span>
              </a>
              <span className="num small">
                {p.contracts.toLocaleString("en-US", { maximumFractionDigits: 2 })} × {Math.round(p.avgEntry * 1000) / 10}¢
              </span>
              <span className={`num small ${p.pnlUsd === null ? "" : p.pnlUsd >= 0 ? "up" : "down"}`}>
                {p.valueUsd !== null ? usd(p.valueUsd) : "—"}
                {p.pnlUsd !== null ? ` (${p.pnlUsd >= 0 ? "+" : "−"}${usd(Math.abs(p.pnlUsd))})` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
