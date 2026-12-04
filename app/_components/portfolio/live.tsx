"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { accountHandle, type AccountHandle, type AccountStatus, type MarketSpec, type TerminalAccount } from "@/lib/terminal/account";
import { useSlice } from "@/lib/terminal/store";
import type { AssetClass } from "@/lib/types";
import type { LiveEvent } from "../../_lib/live";
import { specFromRow, type SpecRow } from "../../trade/_lib/wire";
import type { TxIntent } from "../trade/TxSheet";

// The sheet (review, wallet gate, signing) loads only when a trader acts.
const TxSheet = dynamic(() => import("../trade/TxSheet").then((m) => m.TxSheet), { ssr: false });

export interface LiveData {
  /** The account's owner wallet. */
  owner: string;
  /** What the server read (null when Phoenix did not answer it): painted at once, then refreshed. */
  seed: TerminalAccount | null;
  specs: SpecRow[];
  classes: Record<string, AssetClass>;
  events: LiveEvent[];
  now: number;
}

interface Ctx {
  owner: string;
  handle: AccountHandle;
  specs: Map<string, MarketSpec>;
  classes: Record<string, AssetClass>;
  events: LiveEvent[];
  now: number;
  readOnly: boolean;
  /** Build, simulate and review a transaction for this account; signing waits for the owner's wallet. */
  transact(intent: TxIntent): void;
  /** Re-read Phoenix and the server page (after a confirmed transaction). */
  refresh(): void;
}

const LiveCtx = createContext<Ctx | null>(null);

/**
 * One trader's Phoenix account, live in the browser for every component under
 * it: the account card, the position cards and the funds dialog read the same
 * handle, which reads Phoenix's trader state from the trader's own browser
 * (so a busy server IP never hides a position), re-reads on Phoenix's
 * `traderState` WebSocket nudges and every 20 s, and backs off on 429s.
 */
export function LiveAccount({ data, readOnly, children }: { data: LiveData; readOnly: boolean; children: React.ReactNode }) {
  const router = useRouter();
  const specs = useMemo(() => new Map(data.specs.map((r) => [r[0], specFromRow(r)])), [data.specs]);
  // One handle per owner; the seed only matters when it is created.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const handle = useMemo(() => accountHandle(data.owner, specs, { seed: data.seed, readNow: true }), [data.owner, specs]);
  useEffect(() => handle.start(), [handle]);
  const [tx, setTx] = useState<TxIntent | null>(null);

  const refresh = useCallback(() => {
    handle.refresh();
    router.refresh();
  }, [handle, router]);

  // A market the server did not send specs for (opened since the page loaded): re-render the page once with it.
  const status = useSlice(handle.status);
  const live = status.phase === "ready" ? status.data : null;
  const unknown = live?.account.positions.filter((p) => !specs.has(p.symbol)).map((p) => p.symbol).sort().join(",") ?? "";
  useEffect(() => {
    if (!unknown) return;
    router.refresh();
    // The server's own read is cached for 15 s; keep asking until it sees the new market.
    const t = setInterval(() => router.refresh(), 15_000);
    return () => clearInterval(t);
  }, [unknown, router]);

  const ctx = useMemo<Ctx>(
    () => ({ owner: data.owner, handle, specs, classes: data.classes, events: data.events, now: data.now, readOnly, transact: setTx, refresh }),
    [data.owner, handle, specs, data.classes, data.events, data.now, readOnly, refresh],
  );

  return (
    <LiveCtx.Provider value={ctx}>
      {children}
      {tx ? <TxSheet intent={tx} onClose={() => setTx(null)} onDone={() => setTimeout(refresh, 1200)} /> : null}
    </LiveCtx.Provider>
  );
}

export function useLive(): Ctx {
  const c = useContext(LiveCtx);
  if (!c) throw new Error("useLive outside <LiveAccount>");
  return c;
}

/** The live account (the last good copy while Phoenix is retrying) and the read status. */
export function useLiveAccount(): { acct: TerminalAccount | null; status: AccountStatus } {
  const { handle } = useLive();
  const status = useSlice(handle.status);
  const acct = status.phase === "ready" ? status.data : status.phase === "error" ? status.last : null;
  return { acct, status };
}

/** The Positions tab's count badge, live. */
export function PositionCount() {
  const { acct } = useLiveAccount();
  const n = acct?.account.positions.length ?? 0;
  return n ? <span className="tab-count">{n}</span> : null;
}
