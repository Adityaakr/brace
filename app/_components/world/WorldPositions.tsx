"use client";

import { useCallback, useEffect, useState } from "react";
import { WORLD_FILLED_EVENT } from "@/lib/world/browser";
import { usd } from "@/lib/world/hedge";
import type { WorldPosition } from "@/lib/world/types";
import { ClientTime } from "../ClientTime";
import { SourceBadge } from "../SourceBadge";

// Inline layout instead of a CSS module: the portfolio route loads no extra stylesheet for a list most wallets never show.
const ROW: React.CSSProperties = { display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto auto", gap: "4px 14px", alignItems: "baseline", padding: "10px 0", borderTop: "1px solid var(--line)", fontSize: 14 };
const LIST: React.CSSProperties = { display: "grid", margin: 0, padding: 0, listStyle: "none" };
const INLINE: React.CSSProperties = { padding: 0, border: 0, background: "none", color: "var(--accent)", font: "inherit", textDecoration: "underline", cursor: "pointer" };

/** World positions are re-read this often while the page is open. */
const POLL_MS = 60_000;
const SAVED = "brace.world.positions.v1:";

interface Copy {
  positions: WorldPosition[];
  at: number;
}

type Load =
  | { s: "loading" }
  | { s: "ok"; copy: Copy }
  /** World failed: `last` is the most recent good list (this visit or this tab's earlier one), if any. */
  | { s: "failed"; reason: string; last: Copy | null }
  /** World is not configured on this deployment: nothing to retry. */
  | { s: "off"; reason: string };

function savedCopy(wallet: string): Copy | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(SAVED + wallet) ?? "null") as Copy | null;
    return v && Array.isArray(v.positions) && typeof v.at === "number" ? v : null;
  } catch {
    return null;
  }
}
function keepCopy(wallet: string, c: Copy) {
  try {
    sessionStorage.setItem(SAVED + wallet, JSON.stringify(c));
  } catch {
    /* storage blocked */
  }
}

/**
 * A wallet's World outcome positions (hedges and floors bought from the
 * ticket, or anywhere else), next to its Phoenix perps. Read through Brace's
 * /api/world/positions every minute and shortly after a World fill on this
 * page. A failed read keeps the last good list on screen with its time and
 * a Retry; it never turns positions into an empty list. Renders nothing
 * when World answers with no positions, so a Phoenix-only wallet sees no
 * empty box.
 */
export function WorldPositions({ address }: { address: string }) {
  const [load, setLoad] = useState<Load>({ s: "loading" });
  const fetchNow = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const r = await fetch(`/api/world/positions?wallet=${encodeURIComponent(address)}`, { cache: "no-store", signal });
        const j = (await r.json().catch(() => ({}))) as { positions?: unknown; error?: string; code?: string };
        if (signal?.aborted) return;
        if (r.ok && Array.isArray(j.positions)) {
          const copy = { positions: j.positions as WorldPosition[], at: Date.now() };
          keepCopy(address, copy);
          setLoad({ s: "ok", copy });
        } else if (j.code === "unavailable") {
          setLoad({ s: "off", reason: "World positions are off on this deployment: no World API key is set." });
        } else {
          const reason = j.error ?? "World is not answering right now.";
          setLoad((cur) => ({ s: "failed", reason, last: cur.s === "ok" ? cur.copy : cur.s === "failed" ? cur.last : savedCopy(address) }));
        }
      } catch {
        if (signal?.aborted) return;
        setLoad((cur) => ({ s: "failed", reason: "World is not answering right now.", last: cur.s === "ok" ? cur.copy : cur.s === "failed" ? cur.last : savedCopy(address) }));
      }
    },
    [address],
  );

  useEffect(() => {
    const ac = new AbortController();
    // A copy this tab already read paints at once (labelled with its time) while the fresh read is in flight.
    const saved = savedCopy(address);
    // setState runs after the fetch resolves, not synchronously in the effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchNow(ac.signal);
    const t0 = saved ? setTimeout(() => setLoad((cur) => (cur.s === "loading" ? { s: "failed", reason: "Refreshing from World…", last: saved } : cur)), 0) : undefined;
    // World's indexer lags the chain by a few seconds: read again shortly after a fill.
    const onFill = () => setTimeout(() => void fetchNow(), 4_000);
    window.addEventListener(WORLD_FILLED_EVENT, onFill);
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") void fetchNow();
    }, POLL_MS);
    return () => {
      ac.abort();
      clearTimeout(t0);
      clearInterval(poll);
      window.removeEventListener(WORLD_FILLED_EVENT, onFill);
    };
  }, [fetchNow, address]);

  if (load.s === "loading") return null;
  if (load.s === "ok" && load.copy.positions.length === 0) return null;
  const list = load.s === "ok" ? load.copy.positions : load.s === "failed" ? (load.last?.positions ?? null) : null;
  // A failure with nothing ever read: say so once, with a retry (never an empty list that reads as "no positions").
  return (
    <div className="box-body" data-testid="world-positions">
      <p className="kicker" style={{ margin: "0 0 6px" }}>
        <SourceBadge source="world" label="World" /> positions, settled on Solana
      </p>
      {load.s === "off" ? <p className="tiny faint">{load.reason}</p> : null}
      {load.s === "failed" ? (
        <p className="tiny faint" role="status" data-testid="world-positions-stale">
          {load.reason}
          {load.last ? (
            <>
              {" "}
              Showing the list read at <ClientTime at={load.last.at} />.
            </>
          ) : (
            " Your World positions are not shown until it answers."
          )}{" "}
          <button type="button" style={INLINE} onClick={() => void fetchNow()}>
            Retry
          </button>
        </p>
      ) : null}
      {list && list.length ? (
        <ul style={LIST}>
          {list.map((p, i) => (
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
      ) : null}
    </div>
  );
}
