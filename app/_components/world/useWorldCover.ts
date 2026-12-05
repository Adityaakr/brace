"use client";

import { useCallback, useEffect, useState } from "react";
import { fromBase64, toBase64 } from "@/lib/trade/client";
import { humanizeWalletError } from "@/lib/trade/errors";
import { signTransaction } from "@/lib/wallet/store";
import { announceWorldFill, orderWorld, quoteWorld, submitWorld, waitWorldConfirmed, WorldBuyError } from "@/lib/world/browser";
import { isStale, quoteAge, REQUOTE_MS } from "@/lib/world/hedge";
import type { WorldCoverRequest, WorldCoverResult } from "@/lib/world/types";

export type WorldCoverArgs = Omit<WorldCoverRequest, "wallet" | "market">;

export interface WorldCoverState {
  result: WorldCoverResult | null;
  loading: boolean;
  /** Network failure reaching Brace (World's own refusals arrive as `result`). */
  error: string | null;
  /** Seconds since the shown quote. */
  age: number;
  stale: boolean;
  market: string | undefined;
  setMarket: (ticker: string | undefined) => void;
  refresh: () => void;
}

/**
 * A live World Hedge or Floor quote: fetched when the inputs change, then
 * re-quoted every 5 s while the tab is visible. A quote past its 15 s life
 * reads `stale` and the ticket disables its buy button until the next one
 * lands. Refusals (no key, region, no market) are not polled again.
 */
export function useWorldCover(args: WorldCoverArgs | null): WorldCoverState {
  const [market, setMarket] = useState<string | undefined>(undefined);
  const [result, setResult] = useState<WorldCoverResult | null>(null);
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
        setResult(r);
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

  // A one-second clock for the quote's age; only while there is a quote to age.
  const live = result?.state === "ok";
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [live]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  const q = result?.state === "ok" ? result : null;
  return {
    result,
    loading,
    error,
    age: q ? quoteAge(q.quotedAt, Math.max(now, q.quotedAt)) : 0,
    stale: q ? isStale(q.staleAt, now) : false,
    market,
    setMarket,
    refresh,
  };
}

export type BuyPhase =
  | { step: "idle" }
  | { step: "ordering" | "signing" | "sending" | "confirming"; signature?: string }
  | { step: "done"; signature: string; explorer: string }
  | { step: "failed"; message: string; explorer?: string };

/**
 * Buy the shown quote: re-quote with the wallet on the server (refused if
 * World now pays less than the trader accepted), sign in the wallet, send via
 * Brace to World's Lander, then confirm on Brace's RPC and refresh positions.
 */
export function useWorldBuy(args: WorldCoverArgs | null, market: string | undefined, onFilled?: () => void) {
  const [phase, setPhase] = useState<BuyPhase>({ step: "idle" });
  const busy = phase.step === "ordering" || phase.step === "signing" || phase.step === "sending" || phase.step === "confirming";

  const buy = useCallback(
    async (wallet: string, accepted: { payUsd: number; getUsd: number }) => {
      if (!args || busy) return;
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
        const signature = await submitWorld(toBase64(signed), wallet);
        setPhase({ step: "confirming", signature });
        const c = await waitWorldConfirmed(signature, order.lastValidBlockHeight);
        if (c.state === "confirmed") {
          setPhase({ step: "done", signature, explorer: c.explorer });
          announceWorldFill(signature);
          onFilled?.();
        } else {
          setPhase({ step: "failed", message: c.error ?? "The transaction did not confirm.", explorer: c.explorer });
        }
      } catch (e) {
        setPhase({ step: "failed", message: e instanceof Error ? e.message : String(e) });
      }
    },
    [args, market, busy, onFilled],
  );

  const reset = useCallback(() => setPhase({ step: "idle" }), []);
  return { phase, busy, buy, reset };
}
