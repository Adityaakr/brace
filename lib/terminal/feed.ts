/**
 * One Phoenix WebSocket for the whole tab, shared by every terminal widget.
 *
 * - Subscriptions are reference-counted by key: two widgets asking for the
 *   SOL book share one server subscription; the last one to leave sends the
 *   unsubscribe.
 * - Reconnects with jittered exponential backoff and resubscribes everything.
 * - A silent socket (no frame for IDLE_MS while something is subscribed) is
 *   treated as dead and replaced: browsers expose no ping frames.
 * - A hidden tab drops the socket after HIDDEN_GRACE_MS and reconnects on
 *   return, so a background tab costs no bandwidth or CPU.
 *
 * No SDK, no schema library: frames are JSON, routed by a key built from the
 * same fields the server echoes back. ~1.4 KB gzip.
 */

export type Sub =
  | { channel: "orderbook"; symbol: string }
  | { channel: "fills"; marketSymbol: string }
  | { channel: "candles"; symbol: string; timeframe: string }
  | { channel: "markPrice"; symbol: string }
  | { channel: "fundingRate"; symbol: string }
  | { channel: "traderState"; authority: string; traderPdaIndex: number };

export type FeedStatus = "idle" | "connecting" | "open" | "reconnecting" | "offline";

type Handler = (msg: Record<string, unknown>) => void;

export const PHOENIX_WS = "wss://perp-api.phoenix.trade/v1/ws";
const IDLE_MS = 30_000;
const HIDDEN_GRACE_MS = 60_000;
const MAX_BACKOFF_MS = 15_000;

/** Routing key for a subscription request. */
export function subKey(s: Sub): string {
  switch (s.channel) {
    case "orderbook":
    case "markPrice":
    case "fundingRate":
      return `${s.channel}:${s.symbol.toUpperCase()}`;
    case "fills":
      return `fills:${s.marketSymbol.toUpperCase()}`;
    case "candles":
      return `candles:${s.symbol.toUpperCase()}:${s.timeframe}`;
    case "traderState":
      return `traderState:${s.authority}:${s.traderPdaIndex}`;
  }
}

/** Routing key for an inbound data frame (null for control frames). */
export function frameKey(m: Record<string, unknown>): string | null {
  const ch = m.channel;
  const sym = (v: unknown) => (typeof v === "string" ? v.toUpperCase() : "");
  switch (ch) {
    case "orderbook":
    case "markPrice":
    case "fundingRate":
      return `${ch}:${sym(m.symbol)}`;
    case "candle":
      return `candles:${sym(m.symbol)}:${String(m.timeframe)}`;
    case "fills":
    case "fill":
      return `fills:${sym(m.marketSymbol ?? m.symbol)}`;
    case "traderState":
      return `traderState:${String(m.authority)}:${String(m.traderPdaIndex ?? 0)}`;
    default:
      return null;
  }
}

interface Entry {
  sub: Sub;
  handlers: Set<Handler>;
}

export interface Feed {
  subscribe(sub: Sub, h: Handler): () => void;
  status(): FeedStatus;
  onStatus(l: (s: FeedStatus) => void): () => void;
  /** Frames received since start (for perf tests). */
  stats(): { frames: number; bytes: number; reconnects: number };
  close(): void;
}

export interface FeedOptions {
  url?: string;
  /** Injected for tests. */
  WebSocketImpl?: typeof WebSocket;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  random?: () => number;
  /** Visibility source; defaults to document. */
  visibility?: { hidden(): boolean; on(cb: () => void): () => void } | null;
}

export function createFeed(opts: FeedOptions = {}): Feed {
  const url = opts.url ?? PHOENIX_WS;
  const WS = opts.WebSocketImpl ?? WebSocket;
  const setT = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearT = opts.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const rnd = opts.random ?? Math.random;
  const vis =
    opts.visibility === undefined
      ? typeof document !== "undefined"
        ? {
            hidden: () => document.visibilityState === "hidden",
            on: (cb: () => void) => {
              document.addEventListener("visibilitychange", cb);
              return () => document.removeEventListener("visibilitychange", cb);
            },
          }
        : null
      : opts.visibility;

  const entries = new Map<string, Entry>();
  const statusListeners = new Set<(s: FeedStatus) => void>();
  let ws: WebSocket | null = null;
  let st: FeedStatus = "idle";
  let attempt = 0;
  let retryTimer: unknown = null;
  let idleTimer: unknown = null;
  let hiddenTimer: unknown = null;
  let closed = false;
  let suspended = false;
  const counters = { frames: 0, bytes: 0, reconnects: 0 };

  const setStatus = (s: FeedStatus) => {
    if (s === st) return;
    st = s;
    for (const l of statusListeners) l(s);
  };

  const send = (type: "subscribe" | "unsubscribe", sub: Sub) => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type, subscription: sub }));
  };

  const armIdle = () => {
    if (idleTimer) clearT(idleTimer);
    idleTimer = entries.size ? setT(() => ws?.close(4000, "idle"), IDLE_MS) : null;
  };

  const connect = () => {
    if (closed || suspended || ws || !entries.size) return;
    setStatus(attempt ? "reconnecting" : "connecting");
    let sock: WebSocket;
    try {
      sock = new WS(url);
    } catch {
      scheduleRetry();
      return;
    }
    ws = sock;
    sock.onopen = () => {
      attempt = 0;
      setStatus("open");
      for (const e of entries.values()) send("subscribe", e.sub);
      armIdle();
    };
    sock.onmessage = (ev: MessageEvent) => {
      const data = typeof ev.data === "string" ? ev.data : "";
      counters.frames++;
      counters.bytes += data.length;
      armIdle();
      let m: Record<string, unknown>;
      try {
        m = JSON.parse(data);
      } catch {
        return;
      }
      const key = frameKey(m);
      if (!key) return;
      const e = entries.get(key);
      if (e) for (const h of e.handlers) h(m);
    };
    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null;
      if (idleTimer) clearT(idleTimer);
      idleTimer = null;
      if (closed || suspended || !entries.size) {
        setStatus(suspended ? "offline" : "idle");
        return;
      }
      scheduleRetry();
    };
    sock.onerror = () => {
      // onclose follows and owns the retry.
    };
  };

  const scheduleRetry = () => {
    if (retryTimer || closed) return;
    attempt++;
    counters.reconnects++;
    setStatus("reconnecting");
    const base = Math.min(MAX_BACKOFF_MS, 500 * 2 ** Math.min(attempt - 1, 5));
    retryTimer = setT(() => {
      retryTimer = null;
      connect();
    }, base * (0.6 + 0.8 * rnd()));
  };

  const offVis =
    vis?.on(() => {
      if (vis.hidden()) {
        if (!hiddenTimer) {
          hiddenTimer = setT(() => {
            hiddenTimer = null;
            suspended = true;
            ws?.close(1000, "hidden");
          }, HIDDEN_GRACE_MS);
        }
      } else {
        if (hiddenTimer) clearT(hiddenTimer);
        hiddenTimer = null;
        if (suspended) {
          suspended = false;
          attempt = 0;
          connect();
        }
      }
    }) ?? (() => undefined);

  return {
    subscribe(sub, h) {
      const key = subKey(sub);
      let e = entries.get(key);
      if (!e) {
        e = { sub, handlers: new Set() };
        entries.set(key, e);
        if (ws && ws.readyState === 1) send("subscribe", sub);
        else connect();
      }
      e.handlers.add(h);
      return () => {
        const cur = entries.get(key);
        if (!cur) return;
        cur.handlers.delete(h);
        if (cur.handlers.size) return;
        entries.delete(key);
        send("unsubscribe", cur.sub);
        if (!entries.size) {
          // Keep the socket briefly so a quick route change can reuse it.
          setT(() => {
            if (!entries.size) ws?.close(1000, "unused");
          }, 5_000);
        }
      };
    },
    status: () => st,
    onStatus(l) {
      statusListeners.add(l);
      return () => statusListeners.delete(l);
    },
    stats: () => ({ ...counters }),
    close() {
      closed = true;
      offVis();
      for (const t of [retryTimer, idleTimer, hiddenTimer]) if (t) clearT(t);
      entries.clear();
      ws?.close(1000, "closed");
      ws = null;
      setStatus("idle");
    },
  };
}

let shared: Feed | null = null;
/** The tab's shared feed (browser only). */
export function feed(): Feed {
  shared ??= createFeed();
  return shared;
}
