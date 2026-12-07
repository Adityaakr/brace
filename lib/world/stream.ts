/**
 * World's live prices, relayed. World's websocket (wss://api.world.xyz/api/v1/ws,
 * channel `world_prices`) needs the API key in an `x-api-key` header, which a
 * browser WebSocket cannot send and must never hold. So the server keeps ONE
 * upstream socket per instance and fans ticks out to browsers over
 * server-sent events (app/api/world/stream).
 *
 *   - Subscriptions are ref-counted per ticker: ten visitors watching SOL's
 *     three rounds cost one upstream subscription of three tickers.
 *   - The last tick per ticker is kept, so a new listener paints at once.
 *   - Reconnects with capped exponential backoff and jitter, re-subscribing
 *     every ticker still wanted; closes the socket 20 s after the last
 *     listener leaves.
 *
 * Server only (reads the key).
 */
import { counters } from "@/lib/markets/metrics";
import { worldConfig, type WorldConfig } from "./config";
import { parseTick, type PriceTick } from "./updown";

type Listener = (t: PriceTick) => void;

/** The WebSocket shape the hub needs (Node's global WebSocket, or a test double). */
export interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}
export type SocketFactory = (url: string, headers: Record<string, string>) => SocketLike;

const OPEN = 1;
/** Most tickers one browser stream may watch. */
export const MAX_STREAM_TICKERS = 16;
/** Most tickers the instance relays at once (World's own guidance: scope subscriptions). */
const MAX_HUB_TICKERS = 400;
const IDLE_CLOSE_MS = 20_000;
const MAX_BACKOFF_MS = 15_000;

/** World's websocket URL: WORLD_WS_URL, else the Metadata host's /api/v1/ws. */
export function worldWsUrl(cfg: WorldConfig, env: Record<string, string | undefined> = process.env): string {
  const raw = env.WORLD_WS_URL?.trim();
  if (raw) return raw;
  return `${cfg.apiUrl.replace(/^http/, "ws")}/api/v1/ws`;
}

const nodeSocket: SocketFactory = (url, headers) => {
  // Node's WebSocket (undici) takes headers in its init object; browsers' does not, which is why this relay exists.
  const Ctor = globalThis.WebSocket as unknown as new (u: string, init: { headers: Record<string, string> }) => SocketLike;
  return new Ctor(url, { headers });
};

export interface HubOptions {
  config?: WorldConfig;
  url?: string;
  socket?: SocketFactory;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  random?: () => number;
}

export class PriceHub {
  private readonly cfg: WorldConfig;
  private readonly url: string;
  private readonly socket: SocketFactory;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (t: unknown) => void;
  private readonly random: () => number;
  private ws: SocketLike | null = null;
  private readonly subs = new Map<string, Set<Listener>>();
  private readonly last = new Map<string, PriceTick>();
  private backoff = 500;
  private retryTimer: unknown = null;
  private idleTimer: unknown = null;
  /** Upstream state, for /api/world/status and tests. */
  state: "idle" | "connecting" | "open" | "retrying" = "idle";
  ticks = 0;
  /** Ticks not forwarded because the quote had not changed. */
  dropped = 0;

  constructor(opts: HubOptions = {}) {
    this.cfg = opts.config ?? worldConfig();
    this.url = opts.url ?? worldWsUrl(this.cfg);
    this.socket = opts.socket ?? nodeSocket;
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    this.random = opts.random ?? Math.random;
  }

  get tickers(): string[] {
    return [...this.subs.keys()];
  }

  /** Listen to ticks for `tickers`; returns the unsubscribe. Sends the last known tick of each at once. */
  subscribe(tickers: string[], fn: Listener): () => void {
    if (!this.cfg.configured || !this.cfg.apiKey) throw new Error(this.cfg.reason ?? "World is not configured.");
    const fresh: string[] = [];
    for (const t of tickers) {
      let set = this.subs.get(t);
      if (!set) {
        if (this.subs.size >= MAX_HUB_TICKERS) continue;
        set = new Set();
        this.subs.set(t, set);
        fresh.push(t);
      }
      set.add(fn);
      const seen = this.last.get(t);
      if (seen) fn(seen);
    }
    if (this.idleTimer !== null) {
      this.clearTimer(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.ws && this.ws.readyState === OPEN) {
      if (fresh.length) this.send({ type: "subscribe", channel: "world_prices", tickers: fresh });
    } else if (this.state === "idle") {
      this.connect();
    }
    return () => this.unsubscribe(tickers, fn);
  }

  private unsubscribe(tickers: string[], fn: Listener): void {
    const gone: string[] = [];
    for (const t of tickers) {
      const set = this.subs.get(t);
      if (!set) continue;
      set.delete(fn);
      if (!set.size) {
        this.subs.delete(t);
        this.last.delete(t);
        gone.push(t);
      }
    }
    if (gone.length && this.ws && this.ws.readyState === OPEN) this.send({ type: "unsubscribe", channel: "world_prices", tickers: gone });
    if (!this.subs.size && this.idleTimer === null) {
      this.idleTimer = this.setTimer(() => {
        this.idleTimer = null;
        if (!this.subs.size) this.shutdown();
      }, IDLE_CLOSE_MS);
    }
  }

  private send(msg: unknown): void {
    try {
      this.ws?.send(JSON.stringify(msg));
    } catch {
      /* the close handler reconnects */
    }
  }

  private connect(): void {
    this.state = "connecting";
    const c = counters("world-ws");
    c.calls++;
    let ws: SocketLike;
    try {
      ws = this.socket(this.url, { "x-api-key": this.cfg.apiKey! });
    } catch {
      c.failures++;
      this.retry();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.state = "open";
      this.backoff = 500;
      if (this.subs.size) this.send({ type: "subscribe", channel: "world_prices", tickers: this.tickers });
    };
    ws.onmessage = (ev) => {
      const text = typeof ev.data === "string" ? ev.data : String(ev.data);
      c.bytes += text.length;
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        return;
      }
      const tick = parseTick(raw);
      if (!tick) return;
      const set = this.subs.get(tick.ticker);
      if (!set) return;
      this.ticks++;
      const prev = this.last.get(tick.ticker);
      this.last.set(tick.ticker, tick);
      // World repeats an unchanged quote every slot (~400 ms); browsers only hear changes.
      if (prev && samePrices(prev, tick)) {
        this.dropped++;
        return;
      }
      for (const fn of set) fn(tick);
    };
    ws.onerror = () => {
      c.failures++;
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.subs.size) this.retry();
      else this.state = "idle";
    };
  }

  private retry(): void {
    this.state = "retrying";
    counters("world-ws").retries++;
    const wait = this.backoff + this.random() * 250;
    this.backoff = Math.min(MAX_BACKOFF_MS, this.backoff * 2);
    this.retryTimer = this.setTimer(() => {
      this.retryTimer = null;
      if (this.subs.size) this.connect();
      else this.state = "idle";
    }, wait);
  }

  /** Close the upstream socket and forget every tick (no listeners left, or tests). */
  shutdown(): void {
    if (this.retryTimer !== null) this.clearTimer(this.retryTimer);
    this.retryTimer = null;
    const ws = this.ws;
    this.ws = null;
    this.state = "idle";
    this.last.clear();
    try {
      ws?.close();
    } catch {
      /* already closed */
    }
  }
}

function samePrices(a: PriceTick, b: PriceTick): boolean {
  return a.yesBid === b.yesBid && a.yesAsk === b.yesAsk && a.noBid === b.noBid && a.noAsk === b.noAsk && a.pct === b.pct;
}

let shared: PriceHub | null = null;

/** The instance-wide hub: every browser stream on this instance shares one upstream socket. */
export function priceHub(): PriceHub {
  shared ??= new PriceHub();
  return shared;
}

export function setPriceHubForTests(h: PriceHub | null): void {
  shared?.shutdown();
  shared = h;
}
