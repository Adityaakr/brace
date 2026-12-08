"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { feed } from "@/lib/terminal/feed";
import type { Point, WorldMarketView } from "@/lib/world/market";
import type { PriceTick } from "@/lib/world/updown";

/**
 * One World market, live in the browser:
 *  - the view from /api/world/market/{id} (a ticker, or a rolling round slug
 *    like "sol-15m"), re-read every 10 s for fills, history and past rounds;
 *  - World's prices over Brace's relay (/api/world/stream, server-sent
 *    events; the key stays on the server), each tick a point on the odds line;
 *  - for an Up/Down round, the asset's mark from Phoenix's public feed, a
 *    point a second on the price line;
 *  - when a rolling round closes, the next one.
 * Everything pauses while the tab is hidden.
 */

export type MarketState =
  | { state: "loading" }
  | { state: "ok"; view: WorldMarketView }
  | { state: "off"; message: string }
  | { state: "error"; message: string; retry: boolean };

export type Link = "connecting" | "live" | "off";

const REFRESH_MS = 10_000;
const MAX_POINTS = 720;

async function readView(id: string, spot: boolean, signal: AbortSignal): Promise<MarketState> {
  const r = await fetch(`/api/world/market/${encodeURIComponent(id)}${spot ? "" : "?spot=0"}`, { signal, cache: "no-store" });
  const j = (await r.json().catch(() => ({}))) as Partial<WorldMarketView> & { error?: string; code?: string };
  if (r.ok && j.ticker) return { state: "ok", view: j as WorldMarketView };
  if (j.code === "unavailable" || j.code === "auth") return { state: "off", message: j.error ?? "World is off on this deployment." };
  return { state: "error", message: j.error ?? "World is not answering right now.", retry: r.status !== 404 && r.status !== 400 };
}

const appendPoint = (pts: Point[], p: Point, minGapMs: number): Point[] => {
  const last = pts[pts.length - 1];
  if (last && p.t - last.t < minGapMs) return [...pts.slice(0, -1), { t: last.t, p: p.p }];
  const next = [...pts, p];
  return next.length > MAX_POINTS ? next.slice(next.length - MAX_POINTS) : next;
};

export function useWorldMarket(id: string, initial: WorldMarketView | null) {
  const [st, setSt] = useState<MarketState>(initial ? { state: "ok", view: initial } : { state: "loading" });
  const [link, setLink] = useState<Link>("connecting");
  const [mark, setMark] = useState<number | null>(initial?.spot.at(-1)?.p ?? null);
  const [now, setNow] = useState(() => initial?.asOf ?? Date.now());
  const [nonce, setNonce] = useState(0);
  const view = st.state === "ok" ? st.view : null;
  const ticker = view?.ticker ?? null;
  const rolling = /^[a-z]+-(5m|15m|1h)$/i.test(id);

  // One clock for the countdown and the round's close.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);

  // First read (unless the server sent the view), and again on retry or a new id.
  const haveInitial = useRef(!!initial);
  useEffect(() => {
    if (haveInitial.current) {
      haveInitial.current = false;
      return;
    }
    const ac = new AbortController();
    setSt((s) => (s.state === "ok" && s.view.ticker === id ? s : { state: "loading" }));
    readView(id, true, ac.signal)
      .then((next) => {
        if (ac.signal.aborted) return;
        setSt(next);
        if (next.state === "ok") setMark(next.view.spot.at(-1)?.p ?? null);
      })
      .catch(() => {
        if (!ac.signal.aborted) setSt({ state: "error", message: "Could not reach Brace. Check your connection.", retry: true });
      });
    return () => ac.abort();
  }, [id, nonce]);

  // A failed read that may clear by itself is tried again; a rolling round between closes too.
  const retryable = st.state === "error" && st.retry;
  useEffect(() => {
    if (!retryable) return;
    const t = setTimeout(() => setNonce((n) => n + 1), 4_000);
    return () => clearTimeout(t);
  }, [retryable]);

  // Periodic refresh: fills, history, book, past rounds. A closed rolling round moves to the next one.
  const closed = !!view && view.closeTime > 0 && view.closeTime <= now;
  useEffect(() => {
    if (!ticker) return;
    if (closed && rolling) {
      const t = setTimeout(() => setNonce((n) => n + 1), 1_500);
      return () => clearTimeout(t);
    }
    const ac = new AbortController();
    const tick = async () => {
      if (document.visibilityState === "hidden") return;
      const next = await readView(ticker, false, ac.signal).catch(() => null);
      if (ac.signal.aborted || next?.state !== "ok") return;
      // Keep the price line built from the live feed; take everything else from the read.
      setSt((s) => (s.state === "ok" && s.view.ticker === next.view.ticker ? { state: "ok", view: { ...next.view, spot: s.view.spot, history: mergeHistory(s.view.history, next.view.history) } } : s));
    };
    const t = setInterval(() => void tick(), REFRESH_MS);
    return () => {
      ac.abort();
      clearInterval(t);
    };
  }, [ticker, closed, rolling]);

  // World's prices over the relay.
  useEffect(() => {
    if (!ticker || closed || typeof EventSource === "undefined") return;
    let es: EventSource | null = null;
    const open = () => {
      if (es || document.visibilityState === "hidden") return;
      setLink("connecting");
      es = new EventSource(`/api/world/stream?tickers=${encodeURIComponent(ticker)}`);
      es.addEventListener("ready", () => setLink("live"));
      es.addEventListener("tick", (ev) => {
        let t: PriceTick;
        try {
          t = JSON.parse((ev as MessageEvent<string>).data) as PriceTick;
        } catch {
          return;
        }
        if (t.ticker !== ticker) return;
        setLink("live");
        setSt((s) => {
          if (s.state !== "ok" || s.view.ticker !== ticker) return s;
          const v = s.view;
          const mid = t.yesBid !== null && t.yesAsk !== null ? (t.yesBid + t.yesAsk) / 2 : t.noBid !== null && t.noAsk !== null ? 1 - (t.noBid + t.noAsk) / 2 : null;
          const prob = t.pct ?? mid ?? v.prob;
          const book = {
            yes: v.book.yes ? { ...v.book.yes, bid: t.yesBid, ask: t.yesAsk, at: t.at } : { bid: t.yesBid, ask: t.yesAsk, bidQty: null, askQty: null, at: t.at },
            no: v.book.no ? { ...v.book.no, bid: t.noBid, ask: t.noAsk, at: t.at } : { bid: t.noBid, ask: t.noAsk, bidQty: null, askQty: null, at: t.at },
          };
          const history = prob !== null ? appendPoint(v.history, { t: Date.now(), p: prob }, 1_000) : v.history;
          return { state: "ok", view: { ...v, yesBid: t.yesBid, yesAsk: t.yesAsk, noBid: t.noBid, noAsk: t.noAsk, prob, book, history } };
        });
      });
      es.addEventListener("down", () => {
        setLink("off");
        es?.close();
        es = null;
      });
      es.onerror = () => setLink("connecting");
    };
    const shut = () => {
      es?.close();
      es = null;
    };
    const vis = () => (document.visibilityState === "hidden" ? shut() : open());
    open();
    document.addEventListener("visibilitychange", vis);
    return () => {
      document.removeEventListener("visibilitychange", vis);
      shut();
    };
  }, [ticker, closed]);

  // The asset's live mark from Phoenix (rounds only): the current price against the price to beat.
  const asset = view?.kind === "round" ? view.asset : null;
  useEffect(() => {
    if (!asset || closed) return;
    let last = 0;
    const off = feed().subscribe({ channel: "markPrice", symbol: asset }, (m) => {
      const p = Number(m.markPrice);
      if (!(p > 0)) return;
      setMark(p);
      const t = Date.now();
      if (t - last < 1_000) return;
      last = t;
      setSt((s) => (s.state === "ok" && s.view.asset === asset ? { state: "ok", view: { ...s.view, spot: appendPoint(s.view.spot, { t, p }, 1_000) } } : s));
    });
    return off;
  }, [asset, closed]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { st, view, link, mark, now, closed, rolling, retry };
}

/** The server's history (World's buckets) with the live points after its last bucket. */
function mergeHistory(live: Point[], server: Point[]): Point[] {
  if (!server.length) return live;
  const end = server[server.length - 1].t;
  return [...server, ...live.filter((p) => p.t > end)].slice(-MAX_POINTS);
}
