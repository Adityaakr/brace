"use client";

import { track } from "@/lib/stats/client";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { fromBase64, toBase64 } from "@/lib/trade/client";
import { humanizeWalletError } from "@/lib/trade/errors";
import { signWithBrace } from "@/lib/wallet/signer";
import { announceWorldFill, orderWorld, quoteWorld, sendOutcome, signedTxId, submitWorld, waitWorldConfirmed, wireBlockhash, WorldBuyError, worldExplorer } from "@/lib/world/browser";
import { quoteAge, REQUOTE_MS } from "@/lib/world/hedge";
import type { WorldCoverRequest, WorldCoverResult } from "@/lib/world/types";

/** `market` pins the World market to buy (an Up/Down round); a bracket picked on the ticket overrides it. */
export type WorldCoverArgs = Omit<WorldCoverRequest, "wallet" | "market"> & { market?: string };

export interface WorldCoverState {
  result: WorldCoverResult | null;
  loading: boolean;
  /** Network failure reaching Brace (World's own refusals arrive as `result`). */
  error: string | null;
  /** Seconds since the shown quote reached this browser. */
  age: number;
  /** Past its life, or quoted for other inputs (bracket, size, kind) than the ones now set: not buyable. */
  stale: boolean;
  market: string | undefined;
  setMarket: (ticker: string | undefined) => void;
  refresh: () => void;
}

/** A result, the inputs it answers, and when this browser received it. */
interface Held {
  key: string;
  result: WorldCoverResult;
  receivedAt: number;
}

/**
 * A live World Hedge or Floor quote: fetched when the inputs change, then
 * re-quoted every 5 s while the tab is visible. A quote reads `stale` (and
 * the ticket disables its buy button) once its life has passed on this
 * browser's own clock, timed from when it arrived so a skewed clock cannot
 * keep an old price buyable, or while it answers inputs that have since
 * changed. Refusals (no key, region, no market) are not polled again.
 */
export function useWorldCover(args: WorldCoverArgs | null): WorldCoverState {
  const [picked, setMarket] = useState<string | undefined>(undefined);
  const market = picked ?? args?.market;
  const [held, setHeld] = useState<Held | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [nonce, setNonce] = useState(0);
  const key = args ? JSON.stringify({ ...args, market }) : null;

  useEffect(() => {
    if (!key) return;
    const req = JSON.parse(key) as Omit<WorldCoverRequest, "wallet">;
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    const run = async () => {
      if (document.visibilityState === "hidden") {
        timer = setTimeout(run, REQUOTE_MS);
        return;
      }
      if (first) setLoading(true);
      try {
        const r = await quoteWorld(req, ac.signal);
        if (ac.signal.aborted) return;
        setHeld({ key, result: r, receivedAt: Date.now() });
        setError(null);
        // Only a live quote is worth refreshing; refusals stay put until inputs change.
        if (r.state === "ok" || r.state === "error") timer = setTimeout(run, REQUOTE_MS);
      } catch (e) {
        if (ac.signal.aborted) return;
        setError(e instanceof Error ? e.message : String(e));
        timer = setTimeout(run, REQUOTE_MS * 2);
      } finally {
        if (!ac.signal.aborted && first) setLoading(false);
        first = false;
      }
    };
    void run();
    return () => {
      ac.abort();
      clearTimeout(timer);
    };
  }, [key, nonce]);

  const result = held?.result ?? null;
  // A one-second clock for the quote's age; only while there is a quote to age.
  const live = result?.state === "ok";
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [live]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  const q = result?.state === "ok" && held ? result : null;
  const life = q ? Math.max(0, q.staleAt - q.quotedAt) : 0;
  return {
    result,
    loading,
    error,
    age: q && held ? quoteAge(held.receivedAt, Math.max(now, held.receivedAt)) : 0,
    stale: q && held ? held.key !== key || Math.max(now, held.receivedAt) - held.receivedAt >= life : false,
    market,
    setMarket,
    refresh,
  };
}

/** Sent, but neither confirmed nor expired: buying again could buy twice. */
export interface UnsurePhase {
  step: "unsure";
  /** Which send this is (a later send gets a new one). */
  seq: number;
  /** Null when the answer was lost before Brace learned the transaction id. */
  signature: string | null;
  lastValidBlockHeight: number | null;
  message: string;
  explorer: string | null;
  /** Buy stays off while held: until a definitive check, or BLIND_HOLD_MS when no check can be definitive. */
  held: boolean;
}

export type BuyPhase =
  | { step: "idle" }
  | { step: "ordering" | "signing" | "sending" | "confirming"; signature?: string }
  | { step: "done"; signature: string; explorer: string }
  | { step: "failed"; message: string; explorer?: string; code?: string }
  | UnsurePhase;

/** Long enough for World's blockhash (~150 blocks) to expire, so "pending" rarely outlives it. */
const CONFIRM_BUDGET_MS = 150_000;
/** The order token's life (ORDER_TOKEN_TTL_MS): a signature after it would be refused by /submit. */
const SIGN_BUDGET_MS = 120_000;
/** With no transaction id or no block height, nothing can prove a send expired; after this, buying again is allowed. */
const BLIND_HOLD_MS = 150_000;

/**
 * World buys on this page, shared by every ticket that buys on World (Fix my
 * odds, the Neutralize drawer): they mount and unmount, and none of them may
 * start a buy while another is under way (`claimed`) or while a send may
 * still land (`pending`). Read with useSyncExternalStore, so a ticket mounted
 * before the send learns of it too.
 */
interface Pending {
  seq: number;
  signature: string | null;
  lastValidBlockHeight: number | null;
  sentAt: number;
  held: boolean;
}
interface Shared {
  claimed: boolean;
  pending: Pending | null;
}
const IDLE: Shared = { claimed: false, pending: null };
let shared: Shared = IDLE;
/** Read through a call: the shared state changes across awaits, so no narrowing of it may survive one. */
const now = (): Shared => shared;
let nextSeq = 0;
const listeners = new Set<() => void>();
function setShared(next: Partial<Shared>) {
  shared = { ...shared, ...next };
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
/** Change the pending send only if it is still send `seq`. */
function updatePending(seq: number, next: Partial<Pending> | null) {
  if (shared.pending?.seq !== seq) return;
  setShared({ pending: next === null ? null : { ...shared.pending, ...next } });
}
const checkable = (p: Pending) => p.signature !== null && p.lastValidBlockHeight !== null;
/** A hold that no check can lift lifts itself once the send can no longer land. */
function armBlindHold(seq: number) {
  const p = shared.pending;
  if (!p || p.seq !== seq || checkable(p)) return;
  setTimeout(() => {
    const cur = now().pending;
    if (cur?.seq === seq && !checkable(cur)) updatePending(seq, { held: false });
  }, Math.max(0, p.sentAt + BLIND_HOLD_MS - Date.now()));
}

function unsureOf(p: Pending): UnsurePhase {
  return {
    step: "unsure",
    seq: p.seq,
    signature: p.signature,
    lastValidBlockHeight: p.lastValidBlockHeight,
    explorer: p.signature ? worldExplorer(p.signature) : null,
    held: p.held,
    message: p.signature
      ? "Not confirmed yet, and not expired: check Solscan before buying again."
      : "The send's answer was lost before Brace learned the transaction id: check World positions in your portfolio before buying again.",
  };
}

const ACTIVE = new Set<BuyPhase["step"]>(["ordering", "signing", "sending", "confirming"]);

/** The wallet changed World's order in a way Brace does not relay: nothing was sent, and a fresh quote signed again usually goes through. */
export const signAgain = (p: BuyPhase): boolean => p.step === "failed" && p.code === "wallet-modified";

/**
 * Buy the shown quote: re-quote with the wallet on the server (refused if the
 * market changed or World's price moved past the slippage), sign in the
 * wallet, send via Brace to World's Lander, then confirm on Brace's RPC and
 * refresh positions. Once signed bytes may have left the browser, only a
 * definitive answer brings the buy button back: confirmed, failed on chain,
 * expired by block height, or a refusal Brace made before relaying. Anything
 * else is confirmed by the transaction's id, and while that is unresolved
 * every World ticket on the page shows it ("unsure") and holds its buy.
 */
export function useWorldBuy(args: WorldCoverArgs | null, market: string | undefined, onFilled?: () => void) {
  const [local, setLocal] = useState<BuyPhase>({ step: "idle" });
  const s = useSyncExternalStore(subscribe, () => shared, () => IDLE);
  // This ticket's own flow while it runs; otherwise any send on the page that may still land.
  const phase: BuyPhase = ACTIVE.has(local.step) ? local : s.pending ? unsureOf(s.pending) : local;
  const busy = ACTIVE.has(local.step) || s.claimed || !!s.pending?.held;

  const settle = useCallback(
    async (seq: number, signature: string, lastValidBlockHeight: number | null) => {
      setLocal({ step: "confirming", signature });
      const c = await waitWorldConfirmed(signature, lastValidBlockHeight, { timeoutMs: CONFIRM_BUDGET_MS }).catch(() => null);
      if (c?.state === "confirmed") {
        updatePending(seq, null);
        setLocal({ step: "done", signature, explorer: c.explorer });
        announceWorldFill(signature);
        onFilled?.();
      } else if (!c || c.state === "pending") {
        // Still unresolved: the shared pending send shows as "unsure" on every ticket.
        setLocal({ step: "idle" });
        armBlindHold(seq);
      } else {
        updatePending(seq, null);
        setLocal({ step: "failed", message: c.error ?? "The transaction did not land. Nothing was bought.", explorer: c.explorer });
      }
    },
    [onFilled],
  );

  const buy = useCallback(
    async (wallet: string, accepted: { payUsd: number; getUsd: number; marketTicker: string }) => {
      if (!args || now().claimed || now().pending) return;
      setShared({ claimed: true });
      let seq: number | null = null;
      try {
        setLocal({ step: "ordering" });
        const order = await orderWorld({ ...args, market }, wallet, accepted);
        setLocal({ step: "signing" });
        let signed: Uint8Array;
        let gaveUp: ReturnType<typeof setTimeout> | undefined;
        try {
          // A wallet that never answers must not hold every World ticket on the page: past the order's
          // two-minute life /submit would refuse it anyway, so give up then and never send what it signs later.
          signed = await Promise.race([
            // The one signer path; the World order's own two-minute budget below stays the deadline.
            signWithBrace(fromBase64(order.transaction), { owner: wallet, timeoutMs: SIGN_BUDGET_MS + 1_000 }),
            new Promise<never>((_, reject) => {
              gaveUp = setTimeout(() => reject(new WorldBuyError("The wallet did not answer within two minutes, so this order expired. Nothing was sent; quote again.", "sign")), SIGN_BUDGET_MS);
            }),
          ]);
        } catch (e) {
          throw e instanceof WorldBuyError ? e : new WorldBuyError(humanizeWalletError(e).message, "sign");
        } finally {
          clearTimeout(gaveUp);
        }
        setLocal({ step: "sending" });
        // From here the signed bytes may reach Lander whatever the answer says.
        seq = ++nextSeq;
        // A wallet that signed with a newer blockhash outlives the order's height: until Brace says how long, nothing can call it expired.
        const unsigned = fromBase64(order.transaction);
        const ownHeight = wireBlockhash(signed) !== null && wireBlockhash(signed) === wireBlockhash(unsigned) ? order.lastValidBlockHeight : null;
        setShared({ pending: { seq, signature: signedTxId(signed), lastValidBlockHeight: ownHeight, sentAt: Date.now(), held: true } });
        const sent = await submitWorld(toBase64(signed), wallet, order.token, order.transaction, order.record);
        const signature = sent.signature;
        track("world_buy", { venue: "world", market: order.marketTicker, kind: order.kind, sig: signature }, wallet);
        // The wallet signed with a newer blockhash: Brace's height bound replaces the order's.
        const lvbh = sent.lastValidBlockHeight !== undefined ? sent.lastValidBlockHeight : ownHeight;
        updatePending(seq, { signature, lastValidBlockHeight: lvbh });
        await settle(seq, signature, lvbh);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        const cur = now().pending;
        const p = seq !== null && cur?.seq === seq ? cur : null;
        const out = p ? sendOutcome(e, p.signature) : ({ next: "failed" } as const);
        if (!p || seq === null || out.next === "failed") {
          if (seq !== null) updatePending(seq, null);
          setLocal({ step: "failed", message, ...(e instanceof WorldBuyError ? { code: e.code } : {}) });
        } else if (out.next === "confirm") {
          updatePending(seq, { signature: out.id });
          await settle(seq, out.id, p.lastValidBlockHeight);
        } else {
          setLocal({ step: "idle" });
          armBlindHold(seq);
        }
      } finally {
        setShared({ claimed: false });
      }
    },
    [args, market, settle],
  );

  /** Look again at a send that was neither confirmed nor expired (from any ticket). */
  const recheck = useCallback(() => {
    const p = now().pending;
    if (!p?.signature || now().claimed) return;
    setShared({ claimed: true });
    void settle(p.seq, p.signature, p.lastValidBlockHeight).finally(() => setShared({ claimed: false }));
  }, [settle]);

  /** Start over once the hold has lifted: only for the send this ticket shows, never a newer one. */
  const reset = useCallback(() => {
    if (phase.step === "unsure") {
      if (phase.held) return;
      updatePending(phase.seq, null);
    }
    setLocal({ step: "idle" });
  }, [phase]);
  return { phase, busy, buy, recheck, reset };
}
