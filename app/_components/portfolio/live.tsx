"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { accountHandle, type AccountHandle, type AccountStatus, type FallbackRead, type MarketSpec, type TerminalAccount } from "@/lib/terminal/account";
import { useSlice } from "@/lib/terminal/store";
import type { BuildRequest, TxStatus } from "@/lib/trade/types";
import type { AssetClass } from "@/lib/types";
import type { LiveEvent } from "../../_lib/live";
import { specFromRow, type SpecRow } from "../../trade/_lib/wire";
import { useSavedBook } from "../shell/SideNav";
import type { TxIntent } from "../trade/TxSheet";
import { settled } from "./figures";
import { loadAccount, saveAccount } from "./saved";

// The sheet (review, wallet gate, signing) loads only when a trader acts.
const TxSheet = dynamic(() => import("../trade/TxSheet").then((m) => m.TxSheet), { ssr: false });

export interface LiveData {
  /** The address the page was asked for (a wallet, or a trader account Phoenix resolved to its owner). */
  address: string;
  /** The account's owner wallet. */
  owner: string;
  /** What the server read (null when Phoenix did not answer it): painted at once, then refreshed. */
  seed: TerminalAccount | null;
  specs: SpecRow[];
  classes: Record<string, AssetClass>;
  events: LiveEvent[];
  now: number;
}

/** A transaction that confirmed (or that the wallet sent itself) which the account has not shown yet. */
export interface Pending {
  signature: string;
  /** Slot it confirmed in; null when the wallet broadcast it and Brace has no slot. */
  slot: number | null;
  /** The position it touches (`SYMBOL:subaccount`), when it touches one. */
  key: string | null;
  label: string;
  since: number;
  /** syncing until a Phoenix read includes it; shown once one does; late past SETTLE_LATE_MS. */
  state: "syncing" | "shown" | "late";
}

/** Whether a market's spec is here, on its way, or not to be had (Phoenix does not list it, or Brace could not reach it). */
export type SpecState = "ok" | "loading" | "missing";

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
  /** Re-read Phoenix and the server page. */
  refresh(): void;
  /** Read Phoenix again now, even inside a throttle backoff (a trader's Retry). */
  retry(): void;
  /** After a transaction: re-read until Phoenix shows it, then refresh the page. */
  settle(req: BuildRequest, status: Extract<TxStatus, { state: "confirmed" | "sent" }>): void;
  pending: Pending | null;
  specState(symbol: string): SpecState;
  /** The wallet the trader just switched to, while this page still holds the previous one's account (never shown as theirs). */
  switching: string | null;
}

const LiveCtx = createContext<Ctx | null>(null);

/** Re-reads after a transaction, ms after it confirmed: Phoenix's API trails the chain by a slot or a few seconds. */
export const SETTLE_READS_MS = [1_200, 3_000, 6_000, 10_000, 16_000, 25_000];
export const SETTLE_LATE_MS = 30_000;

const LABEL: Record<BuildRequest["action"], string> = {
  order: "Order",
  cancel: "Cancel",
  tpsl: "TP / SL",
  transfer: "Transfer",
  deposit: "Deposit",
  withdraw: "Withdrawal",
  activate: "Activation",
};

/** Brace's server copy of the raw trader state: the second source when this browser cannot reach Phoenix. */
async function serverCopy(owner: string): Promise<FallbackRead | null> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 9_000);
  try {
    const r = await fetch(`/api/portfolio/state?owner=${encodeURIComponent(owner)}`, { cache: "no-store", signal: ac.signal });
    return r.ok ? ((await r.json()) as FallbackRead) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/**
 * One trader's Phoenix account, live in the browser for every component under
 * it: the account card, the position cards and the funds dialog read the same
 * handle, which reads Phoenix's trader state from the trader's own browser
 * (so a busy server IP never hides a position), re-reads on Phoenix's
 * `traderState` WebSocket nudges and every 20 s, backs off on 429s, asks
 * Brace's server when the browser cannot reach Phoenix, and paints the last
 * good copy kept in this browser while the first read is in flight.
 */
export function LiveAccount({ data, readOnly, children }: { data: LiveData; readOnly: boolean; children: React.ReactNode }) {
  // Everything below is per owner: a wallet switch starts clean.
  return (
    <Live key={data.owner} data={data} readOnly={readOnly}>
      {children}
    </Live>
  );
}

interface Extra {
  classes: Record<string, AssetClass>;
  events: LiveEvent[];
  /** Symbols Phoenix does not list, or whose spec Brace gave up fetching for now. */
  missing: string[];
}

function Live({ data, readOnly, children }: { data: LiveData; readOnly: boolean; children: React.ReactNode }) {
  const router = useRouter();
  // One spec map and one handle per owner, made once: later specs (a refreshed page, a fetched market) merge into
  // the same map, so a refresh never resets the account on screen.
  const book = useMemo(() => {
    const specs = new Map<string, MarketSpec>(data.specs.map((r) => [r[0], specFromRow(r)]));
    const owner = data.owner;
    const handle = accountHandle(owner, specs, { seed: data.seed, readNow: true, restore: () => loadAccount(owner), persist: saveAccount, fallback: () => serverCopy(owner) });
    return { specs, handle };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- made once per owner (the component is keyed by it)
  }, []);
  const { specs, handle } = book;
  useEffect(() => handle.start(), [handle]);
  const [tx, setTx] = useState<TxIntent | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [extra, setExtra] = useState<Extra>({ classes: {}, events: [], missing: [] });

  // A refreshed page may carry specs for markets opened since: add them and re-price the last read.
  useEffect(() => {
    let added = false;
    for (const r of data.specs) {
      if (!specs.has(r[0])) {
        specs.set(r[0], specFromRow(r));
        added = true;
      }
    }
    if (added) handle.reparse();
  }, [data.specs, specs, handle]);

  const refresh = useCallback(() => {
    handle.refresh();
    router.refresh();
  }, [handle, router]);
  const retry = useCallback(() => {
    handle.retry();
    router.refresh();
  }, [handle, router]);

  // A position in a market this page has no spec for: fetch that market's spec and releases instead of hiding it.
  const status = useSlice(handle.status);
  const live = status.phase === "ready" ? status.data : status.phase === "error" ? status.last : null;
  const need =
    live?.account.positions
      .map((p) => p.symbol)
      .filter((sym, i, all) => all.indexOf(sym) === i && !specs.has(sym) && !extra.missing.includes(sym))
      .sort()
      .join(",") ?? "";
  useEffect(() => {
    if (!need) return;
    let alive = true;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const go = async () => {
      try {
        const r = await fetch(`/api/portfolio/markets?symbols=${encodeURIComponent(need)}`, { cache: "no-store" });
        if (!r.ok) throw new Error(String(r.status));
        const j = (await r.json()) as { specs: SpecRow[]; classes: Record<string, AssetClass>; events: LiveEvent[]; unknown: string[] };
        if (!alive) return;
        for (const row of j.specs) specs.set(row[0], specFromRow(row));
        setExtra((x) => ({
          classes: { ...x.classes, ...j.classes },
          events: [...x.events, ...j.events.filter((e) => !x.events.some((o) => o.id === e.id))],
          missing: [...new Set([...x.missing, ...j.unknown])],
        }));
        handle.reparse();
      } catch {
        if (!alive) return;
        tries++;
        // After three misses, show those positions with what Phoenix itself reports (a refreshed page can still bring the spec).
        if (tries === 3) setExtra((x) => ({ ...x, missing: [...new Set([...x.missing, ...need.split(",")])] }));
        if (tries < 3) timer = setTimeout(() => void go(), 1_500 * 2 ** tries);
      }
    };
    void go();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [need, specs, handle]);

  // After a transaction: read again on a short schedule until Phoenix shows it.
  const settle = useCallback<Ctx["settle"]>((req, st) => {
    const key = req.action === "order" || req.action === "cancel" || req.action === "tpsl" ? `${req.symbol}:${req.subaccountIndex}` : null;
    setPending({ signature: st.signature, slot: st.state === "confirmed" ? st.slot : null, key, label: LABEL[req.action], since: Date.now(), state: "syncing" });
  }, []);
  useEffect(() => {
    if (pending?.state !== "syncing") return;
    const timers = SETTLE_READS_MS.map((ms) => setTimeout(() => handle.refresh(), ms));
    timers.push(setTimeout(() => setPending((p) => (p && p.signature === pending.signature && p.state === "syncing" ? { ...p, state: "late" } : p)), SETTLE_LATE_MS));
    return () => timers.forEach(clearTimeout);
  }, [pending?.signature, pending?.state, handle]);
  const fresh = status.phase === "ready" ? status.data : null;
  useEffect(() => {
    if (!pending || pending.state === "shown" || !fresh || !settled(pending, fresh)) return;
    // The read that shows it: mark it and refresh the server-read parts of the page (history, World).
    const sig = pending.signature;
    const t = setTimeout(() => setPending((p) => (p && p.signature === sig ? { ...p, state: "shown" } : p)), 0);
    router.refresh();
    return () => clearTimeout(t);
  }, [pending, fresh, router]);
  useEffect(() => {
    if (pending?.state !== "shown") return;
    const sig = pending.signature;
    const t = setTimeout(() => setPending((p) => (p && p.signature === sig && p.state === "shown" ? null : p)), 6_000);
    return () => clearTimeout(t);
  }, [pending?.state, pending?.signature]);

  const classes = useMemo(() => ({ ...extra.classes, ...data.classes }), [extra.classes, data.classes]);
  const events = useMemo(() => [...data.events, ...extra.events.filter((e) => !data.events.some((o) => o.id === e.id))], [data.events, extra.events]);
  const specState = useCallback((sym: string): SpecState => (specs.has(sym) ? "ok" : extra.missing.includes(sym) ? "missing" : "loading"), [specs, extra.missing]);
  // A wallet switch saves the new book at once; the server's page for it follows. Until then, show nothing of the old one.
  const saved = useSavedBook();
  const switching = !readOnly && saved !== null && saved !== data.owner && saved !== data.address ? saved : null;

  const ctx = useMemo<Ctx>(
    () => ({ owner: data.owner, handle, specs, classes, events, now: data.now, readOnly, transact: setTx, refresh, retry, settle, pending, specState, switching }),
    [data.owner, handle, specs, classes, events, data.now, readOnly, refresh, retry, settle, pending, specState, switching],
  );

  return (
    <LiveCtx.Provider value={ctx}>
      {children}
      {tx ? <TxSheet intent={tx} onClose={() => setTx(null)} onDone={(req, _build, st) => settle(req, st)} /> : null}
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
  const { handle, switching } = useLive();
  const status = useSlice(handle.status);
  // Mid-switch, the account in hand is the previous wallet's: every figure waits for the new one.
  if (switching) return { acct: null, status: { phase: "loading", authority: switching } };
  const acct = status.phase === "ready" ? status.data : status.phase === "error" ? status.last : null;
  return { acct, status };
}

/** The Positions tab's count badge, live. */
export function PositionCount() {
  const { acct } = useLiveAccount();
  const n = acct?.account.positions.length ?? 0;
  return n ? <span className="tab-count">{n}</span> : null;
}
