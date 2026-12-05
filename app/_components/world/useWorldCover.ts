"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fromBase64, toBase64 } from "@/lib/trade/client";
import { humanizeWalletError } from "@/lib/trade/errors";
import { signTransaction } from "@/lib/wallet/store";
import { announceWorldFill, orderWorld, quoteWorld, signedTxId, submitWorld, waitWorldConfirmed, WorldBuyError } from "@/lib/world/browser";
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

export type BuyPhase =
  | { step: "idle" }
  | { step: "ordering" | "signing" | "sending" | "confirming"; signature?: string }
  | { step: "done"; signature: string; explorer: string }
  | { step: "failed"; message: string; explorer?: string }
  /** Sent, but neither confirmed nor expired yet: buying again could buy twice. */
  | { step: "unsure"; signature: string; lastValidBlockHeight: number | null; message: string; explorer: string };

/** Long enough for World's blockhash (~150 blocks) to expire, so "pending" rarely outlives it. */
const CONFIRM_BUDGET_MS = 150_000;

/**
 * Buy the shown quote: re-quote with the wallet on the server (refused if the
 * market changed or World's price moved past the slippage), sign in the
 * wallet, send via Brace to World's Lander, then confirm on Brace's RPC and
 * refresh positions. A send whose answer is lost or refused after signing is
 * still confirmed by its id; until it confirms or expires, Buy stays off
 * ("unsure") so a slow fill is never bought twice.
 */
export function useWorldBuy(args: WorldCoverArgs | null, market: string | undefined, onFilled?: () => void) {
  const [phase, setPhase] = useState<BuyPhase>({ step: "idle" });
  const running = useRef(false);
  const busy = phase.step === "ordering" || phase.step === "signing" || phase.step === "sending" || phase.step === "confirming" || phase.step === "unsure";

  const settle = useCallback(
    async (signature: string, lastValidBlockHeight: number | null, note?: string) => {
      setPhase({ step: "confirming", signature });
      const c = await waitWorldConfirmed(signature, lastValidBlockHeight, { timeoutMs: CONFIRM_BUDGET_MS });
      if (c.state === "confirmed") {
        setPhase({ step: "done", signature, explorer: c.explorer });
        announceWorldFill(signature);
        onFilled?.();
      } else if (c.state === "pending") {
        setPhase({
          step: "unsure",
          signature,
          lastValidBlockHeight,
          explorer: c.explorer,
          message: "Not confirmed yet, and not expired: check Solscan before buying again.",
        });
      } else {
        setPhase({ step: "failed", message: note ?? c.error ?? "The transaction did not land. Nothing was bought.", explorer: c.explorer });
      }
    },
    [onFilled],
  );

  const buy = useCallback(
    async (wallet: string, accepted: { payUsd: number; getUsd: number; marketTicker: string }) => {
      if (!args || running.current) return;
      running.current = true;
      let sent: { id: string | null; lvbh: number | null } | null = null;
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
        sent = { id: signedTxId(signed), lvbh: order.lastValidBlockHeight };
        const signature = await submitWorld(toBase64(signed), wallet, order.token);
        await settle(signature, order.lastValidBlockHeight);
      } catch (e) {
        const id = (e instanceof WorldBuyError ? e.expected : null) ?? (e instanceof WorldBuyError && e.code === "send-unknown" ? sent?.id : null);
        const message = e instanceof Error ? e.message : String(e);
        // Signed and possibly sent: confirm it before the button comes back.
        if (id) await settle(id, sent?.lvbh ?? null, message).catch(() => setPhase({ step: "failed", message }));
        else setPhase({ step: "failed", message });
      } finally {
        running.current = false;
      }
    },
    [args, market, settle],
  );

  /** Look again at a send that was neither confirmed nor expired. */
  const recheck = useCallback(() => {
    if (phase.step !== "unsure" || running.current) return;
    running.current = true;
    void settle(phase.signature, phase.lastValidBlockHeight).finally(() => {
      running.current = false;
    });
  }, [phase, settle]);

  const reset = useCallback(() => setPhase({ step: "idle" }), []);
  return { phase, busy, buy, recheck, reset };
}
