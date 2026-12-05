"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fromBase64, toBase64 } from "@/lib/trade/client";
import { humanizeWalletError } from "@/lib/trade/errors";
import { signTransaction } from "@/lib/wallet/store";
import { announceWorldFill, orderWorld, quoteWorld, sendOutcome, signedTxId, submitWorld, waitWorldConfirmed, WorldBuyError, worldExplorer } from "@/lib/world/browser";
import { quoteAge, REQUOTE_MS } from "@/lib/world/hedge";
import type { WorldCoverRequest, WorldCoverResult } from "@/lib/world/types";

export type WorldCoverArgs = Omit<WorldCoverRequest, "wallet" | "market">;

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
  const [market, setMarket] = useState<string | undefined>(undefined);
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
  /** Null when the answer was lost before Brace learned the transaction id. */
  signature: string | null;
  lastValidBlockHeight: number | null;
  message: string;
  explorer: string | null;
  /** Buy stays off while held. Released by a definitive check, or after BLIND_HOLD_MS when no check can be definitive. */
  held: boolean;
  /** When the hold lifts on its own (null: only a check can lift it). */
  retryAt: number | null;
}

export type BuyPhase =
  | { step: "idle" }
  | { step: "ordering" | "signing" | "sending" | "confirming"; signature?: string }
  | { step: "done"; signature: string; explorer: string }
  | { step: "failed"; message: string; explorer?: string }
  | UnsurePhase;

/** Long enough for World's blockhash (~150 blocks) to expire, so "pending" rarely outlives it. */
const CONFIRM_BUDGET_MS = 150_000;
/** With no transaction id or no block height, nothing can prove a send expired; after this, buying again is allowed. */
const BLIND_HOLD_MS = 150_000;

/**
 * The World send on this page whose outcome is not known yet. Module state,
 * not component state: the tickets that buy on World mount and unmount (the
 * Fix my odds panel, the Neutralize drawer), and remounting must not bring
 * the buy button back while a send may still land.
 */
let pendingSend: { signature: string | null; lastValidBlockHeight: number | null; sentAt: number } | null = null;

function unsureFrom(p: NonNullable<typeof pendingSend>, now: number): UnsurePhase {
  const checkable = p.signature !== null && p.lastValidBlockHeight !== null;
  const retryAt = checkable ? null : p.sentAt + BLIND_HOLD_MS;
  return {
    step: "unsure",
    signature: p.signature,
    lastValidBlockHeight: p.lastValidBlockHeight,
    explorer: p.signature ? worldExplorer(p.signature) : null,
    held: retryAt === null || now < retryAt,
    retryAt,
    message: p.signature
      ? "Not confirmed yet, and not expired: check Solscan before buying again."
      : "The send's answer was lost before Brace learned the transaction id: check World positions in your portfolio before buying again.",
  };
}

/**
 * Buy the shown quote: re-quote with the wallet on the server (refused if the
 * market changed or World's price moved past the slippage), sign in the
 * wallet, send via Brace to World's Lander, then confirm on Brace's RPC and
 * refresh positions. Once signed bytes may have left the browser, only a
 * definitive answer brings the buy button back: confirmed, failed, expired
 * by block height, or a refusal Brace made before relaying. Anything else
 * (a lost answer, a 5xx, a Lander error) is confirmed by the transaction's
 * id, and while that is unknown the ticket holds ("unsure"), page-wide.
 */
export function useWorldBuy(args: WorldCoverArgs | null, market: string | undefined, onFilled?: () => void) {
  const [phase, setPhase] = useState<BuyPhase>(() => (pendingSend ? unsureFrom(pendingSend, Date.now()) : { step: "idle" }));
  const running = useRef(false);
  const busy =
    phase.step === "ordering" || phase.step === "signing" || phase.step === "sending" || phase.step === "confirming" || (phase.step === "unsure" && phase.held);

  // A hold with no definitive check lifts on its own once the send can no longer land.
  const retryAt = phase.step === "unsure" ? phase.retryAt : null;
  useEffect(() => {
    if (retryAt === null) return;
    const t = setTimeout(() => setPhase((p) => (p.step === "unsure" ? { ...p, held: false } : p)), Math.max(0, retryAt - Date.now()));
    return () => clearTimeout(t);
  }, [retryAt]);

  const settle = useCallback(
    async (signature: string, lastValidBlockHeight: number | null) => {
      setPhase({ step: "confirming", signature });
      const c = await waitWorldConfirmed(signature, lastValidBlockHeight, { timeoutMs: CONFIRM_BUDGET_MS }).catch(() => null);
      if (c?.state === "confirmed") {
        pendingSend = null;
        setPhase({ step: "done", signature, explorer: c.explorer });
        announceWorldFill(signature);
        onFilled?.();
      } else if (!c || c.state === "pending") {
        setPhase(unsureFrom(pendingSend ?? { signature, lastValidBlockHeight, sentAt: Date.now() }, Date.now()));
      } else {
        pendingSend = null;
        setPhase({ step: "failed", message: c.error ?? "The transaction did not land. Nothing was bought.", explorer: c.explorer });
      }
    },
    [onFilled],
  );

  const buy = useCallback(
    async (wallet: string, accepted: { payUsd: number; getUsd: number; marketTicker: string }) => {
      if (!args || running.current || pendingSend) return;
      running.current = true;
      try {
        setPhase({ step: "ordering" });
        const order = await orderWorld({ ...args, market }, wallet, accepted);
        setPhase({ step: "signing" });
        let signed: Uint8Array;
        try {
          signed = await signTransaction(fromBase64(order.transaction));
        } catch (e) {
          throw new WorldBuyError(humanizeWalletError(e).message, "sign");
        }
        setPhase({ step: "sending" });
        // From here the signed bytes may reach Lander whatever the answer says.
        pendingSend = { signature: signedTxId(signed), lastValidBlockHeight: order.lastValidBlockHeight, sentAt: Date.now() };
        const signature = await submitWorld(toBase64(signed), wallet, order.token);
        pendingSend = { ...pendingSend, signature };
        await settle(signature, order.lastValidBlockHeight);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        const out = pendingSend ? sendOutcome(e, pendingSend.signature) : ({ next: "failed" } as const);
        if (out.next === "failed" || !pendingSend) {
          pendingSend = null;
          setPhase({ step: "failed", message });
        } else if (out.next === "confirm") {
          pendingSend = { ...pendingSend, signature: out.id };
          await settle(out.id, pendingSend.lastValidBlockHeight);
        } else {
          setPhase(unsureFrom(pendingSend, Date.now()));
        }
      } finally {
        running.current = false;
      }
    },
    [args, market, settle],
  );

  /** Look again at a send that was neither confirmed nor expired. */
  const recheck = useCallback(() => {
    if (phase.step !== "unsure" || !phase.signature || running.current) return;
    running.current = true;
    void settle(phase.signature, phase.lastValidBlockHeight).finally(() => {
      running.current = false;
    });
  }, [phase, settle]);

  /** Start over: only once no hold is left (the send can no longer land, or was refused). */
  const reset = useCallback(() => {
    if (phase.step === "unsure" && phase.held) return;
    pendingSend = null;
    setPhase({ step: "idle" });
  }, [phase]);
  return { phase, busy, buy, recheck, reset };
}
