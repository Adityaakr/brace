/**
 * Live state for one market: mark, funding, 24h stats, the L2 book and the
 * tape. Fed by the shared Phoenix WebSocket; 24h stats come from one small
 * REST read every 15 s while the tab is visible (the stats channel sends
 * every market at ~50 KB/s, too much to subscribe to for one row).
 *
 * A store lives while some widget holds it (ref-counted) and is dropped a
 * few seconds after the last release, so switching markets frees the old
 * book and tape.
 */
import type { BookLevel } from "@/lib/trade/types";
import { cleanSide } from "./book";
import { feed, type Feed } from "./feed";
import { slice, type Slice } from "./store";

export const PHOENIX_API = "https://perp-api.phoenix.trade";

export interface Tick {
  symbol: string;
  mark: number | null;
  oracle: number | null;
  prevDay: number | null;
  /** Fraction, e.g. -0.013. */
  change24h: number | null;
  volume24hUsd: number | null;
  openInterest: number | null;
  /** Hourly funding rate as a fraction. */
  fundingHourly: number | null;
  at: number;
}

export interface Book {
  bids: BookLevel[];
  asks: BookLevel[];
  at: number;
}

export interface Print {
  at: number;
  price: number;
  size: number;
  side: "buy" | "sell";
  sig: string;
}

export interface MarketStore {
  symbol: string;
  tick: Slice<Tick>;
  book: Slice<Book | null>;
  tape: Slice<Print[]>;
}

const TAPE_MAX = 60;
const STATS_MS = 15_000;

export interface Seed {
  tick?: Partial<Tick>;
  book?: Book | null;
  tape?: Print[];
}

interface Held {
  store: MarketStore;
  refs: number;
  stop: (() => void) | null;
  drop: ReturnType<typeof setTimeout> | null;
}
const held = new Map<string, Held>();

/** Parse fills frames/REST rows, newest first. */
export function parsePrints(raw: unknown): Print[] {
  if (!Array.isArray(raw)) return [];
  const out: Print[] = [];
  for (const f of raw as Record<string, unknown>[]) {
    const base = Number(f.baseQty);
    const price = Number(f.price);
    const at = Date.parse(String(f.timestamp));
    if (!Number.isFinite(base) || base === 0 || !(price > 0) || !Number.isFinite(at)) continue;
    out.push({ at, price, size: Math.abs(base), side: base > 0 ? "buy" : "sell", sig: String(f.transactionSignature ?? "") });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Merge new prints into the tape (newest first), dropping duplicates by signature+price+size. */
export function mergeTape(tape: Print[], incoming: Print[], max = TAPE_MAX): Print[] {
  if (!incoming.length) return tape;
  const seen = new Set(tape.slice(0, 20).map((p) => `${p.sig}|${p.price}|${p.size}`));
  const fresh = incoming.filter((p) => !seen.has(`${p.sig}|${p.price}|${p.size}`));
  if (!fresh.length) return tape;
  return [...fresh, ...tape].sort((a, b) => b.at - a.at).slice(0, max);
}

export function parseStats(j: Record<string, unknown>, symbol: string, prev: Tick): Tick {
  const n = (k: string) => (typeof j[k] === "number" && Number.isFinite(j[k]) ? (j[k] as number) : null);
  const mark = n("mark_price");
  const prevDay = n("prev_day_mark_price");
  return {
    symbol,
    mark: prev.mark ?? mark,
    oracle: n("oracle_price") ?? prev.oracle,
    prevDay: prevDay ?? prev.prevDay,
    change24h: prevDay && (prev.mark ?? mark) ? (prev.mark ?? mark)! / prevDay - 1 : prev.change24h,
    volume24hUsd: n("day_volume_usd") ?? prev.volume24hUsd,
    openInterest: n("open_interest") ?? prev.openInterest,
    fundingHourly: n("current_funding_rate") !== null ? n("current_funding_rate")! / 100 : prev.fundingHourly,
    at: Date.now(),
  };
}

function start(store: MarketStore, f: Feed): () => void {
  const sym = store.symbol;
  const offs: (() => void)[] = [];
  offs.push(
    f.subscribe({ channel: "orderbook", symbol: sym }, (m) => {
      const ob = m.orderbook as { bids?: unknown; asks?: unknown } | undefined;
      if (!ob) return;
      store.book.set({ bids: cleanSide(ob.bids), asks: cleanSide(ob.asks), at: Date.now() });
    }),
  );
  offs.push(
    f.subscribe({ channel: "markPrice", symbol: sym }, (m) => {
      const p = Number(m.markPrice);
      if (!(p > 0)) return;
      store.tick.update((t) => ({ ...t, mark: p, change24h: t.prevDay ? p / t.prevDay - 1 : t.change24h, at: Date.now() }));
    }),
  );
  offs.push(
    f.subscribe({ channel: "fundingRate", symbol: sym }, (m) => {
      const r = Number(m.funding);
      // Phoenix sends the hourly rate in percent.
      if (Number.isFinite(r)) store.tick.update((t) => ({ ...t, fundingHourly: r / 100 }));
    }),
  );
  offs.push(
    f.subscribe({ channel: "fills", marketSymbol: sym }, (m) => {
      const prints = parsePrints(m.fills);
      if (prints.length) store.tape.update((t) => mergeTape(t, prints));
    }),
  );

  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const poll = async () => {
    if (stopped) return;
    if (typeof document === "undefined" || document.visibilityState !== "hidden") {
      try {
        const r = await fetch(`${PHOENIX_API}/v1/market/${encodeURIComponent(sym)}/stats/latest`, { cache: "no-store" });
        if (r.ok) store.tick.set(parseStats((await r.json()) as Record<string, unknown>, sym, store.tick.get()));
      } catch {
        /* keep the last stats */
      }
    }
    if (!stopped) timer = setTimeout(poll, STATS_MS);
  };
  void poll();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    for (const off of offs) off();
  };
}

function entry(symbol: string, seed: Seed): Held {
  const key = symbol.toUpperCase();
  // On the server every render gets its own store: a module-level cache there
  // would outlive the request and render another visitor's (stale) book.
  const server = typeof window === "undefined";
  let h = server ? undefined : held.get(key);
  if (!h) {
    const store: MarketStore = {
      symbol: key,
      tick: slice<Tick>({
        symbol: key,
        mark: null,
        oracle: null,
        prevDay: null,
        change24h: null,
        volume24hUsd: null,
        openInterest: null,
        fundingHourly: null,
        at: 0,
        ...seed.tick,
      }),
      book: slice<Book | null>(seed.book ?? null),
      tape: slice<Print[]>(seed.tape ?? []),
    };
    h = { store, refs: 0, stop: null, drop: null };
    if (server) return h;
    held.set(key, h);
    scheduleDrop(key, h, 10_000);
  }
  return h;
}

function scheduleDrop(key: string, h: Held, ms: number) {
  if (h.drop) clearTimeout(h.drop);
  h.drop = setTimeout(() => {
    h.drop = null;
    if (h.refs > 0) return;
    h.stop?.();
    h.stop = null;
    if (held.get(key) === h) held.delete(key);
  }, ms);
}

/**
 * The store for `symbol`, created (seeded from the server render) if needed
 * but not connected: safe to call during render. `holdMarket` connects it.
 */
export function marketStore(symbol: string, seed: Seed = {}): MarketStore {
  return entry(symbol, seed).store;
}

/** Connect the store for `symbol` to Phoenix while held; the returned function releases it. */
export function holdMarket(symbol: string, seed: Seed = {}, f: Feed = feed()): [MarketStore, () => void] {
  const key = symbol.toUpperCase();
  const h = entry(key, seed);
  if (h.drop) {
    clearTimeout(h.drop);
    h.drop = null;
  }
  if (!h.stop) h.stop = start(h.store, f);
  h.refs++;
  let released = false;
  return [
    h.store,
    () => {
      if (released) return;
      released = true;
      h.refs--;
      if (h.refs <= 0) scheduleDrop(key, h, 3_000);
    },
  ];
}
