/**
 * Server-side Phoenix access for the trade path: one long-lived Rise SDK
 * client per server instance (Fluid Compute reuses instances, so the exchange
 * snapshot and PDA cache stay warm across requests) plus a tiny cached
 * orderbook reader.
 *
 * Never import this from a client component: the SDK is ~1.3 MB.
 */
import { createPhoenixClient } from "@ellipsis-labs/rise";
import type { Orderbook } from "../types";
import { flightEnabled, readTradeConfig, type TradeConfig } from "../config";

type RiseClient = ReturnType<typeof createPhoenixClient>;
type Snapshot = Awaited<ReturnType<RiseClient["exchange"]["ready"]>>;
export type SnapshotMarket = Snapshot["markets"][number];

export interface PhoenixMetrics {
  calls: number;
}

/** Refresh the exchange snapshot this often; markets/tiers change rarely. */
const SNAPSHOT_TTL_MS = 10 * 60_000;
const BOOK_TTL_MS = 1_500;

interface State {
  client: RiseClient;
  config: TradeConfig;
  snapshotAt: number;
  snapshot: Promise<Snapshot> | null;
}

let state: State | null = null;

export function phoenix(config: TradeConfig = readTradeConfig()): State {
  if (state && state.config === config) return state;
  if (state && JSON.stringify(state.config) === JSON.stringify(config)) return state;
  state?.client.dispose();
  const client = createPhoenixClient({
    apiUrl: config.phoenixApiUrl,
    rpcUrl: config.rpcUrl,
    ws: false,
    exchangeMetadata: { stream: false },
    pdaCache: { maxEntries: 1024 },
    ...(flightEnabled(config) && config.builderAuthority
      ? {
          flight: {
            builderAuthority: config.builderAuthority as never,
            builderPdaIndex: config.builderPdaIndex,
            builderSubaccountIndex: config.builderSubaccountIndex,
          },
        }
      : {}),
  });
  state = { client, config, snapshotAt: 0, snapshot: null };
  return state;
}

/** The exchange snapshot (markets, tiers, lot sizes), cached for 10 minutes. */
export async function exchangeSnapshot(s: State, metrics?: PhoenixMetrics): Promise<Snapshot> {
  if (!s.snapshot || Date.now() - s.snapshotAt > SNAPSHOT_TTL_MS) {
    if (metrics) metrics.calls++;
    s.snapshotAt = Date.now();
    s.snapshot = s.client.exchange.ready().catch((e) => {
      s.snapshot = null;
      throw e;
    });
  }
  return s.snapshot;
}

export async function marketFor(s: State, symbol: string, metrics?: PhoenixMetrics): Promise<SnapshotMarket | null> {
  const snap = await exchangeSnapshot(s, metrics);
  const want = symbol.trim().toUpperCase();
  return (
    snap.markets.find((m) => m.symbol.toUpperCase() === want) ??
    snap.markets.find((m) => m.symbol.toUpperCase() === `${want}-PERP`) ??
    null
  );
}

const books = new Map<string, { at: number; book: Promise<Orderbook> }>();

/** L2 book for one market, cached 1.5 s and shared by concurrent requests. */
export function orderbook(
  config: TradeConfig,
  symbol: string,
  metrics?: PhoenixMetrics,
  fetchImpl: typeof fetch = fetch,
): Promise<Orderbook> {
  const hit = books.get(symbol);
  if (hit && Date.now() - hit.at < BOOK_TTL_MS) return hit.book;
  if (metrics) metrics.calls++;
  const book = (async () => {
    const res = await fetchImpl(`${config.phoenixApiUrl}/v1/view/orderbook/${encodeURIComponent(symbol)}`, {
      signal: AbortSignal.timeout(5_000),
      headers: { accept: "application/json" },
    });
    if (!res.ok) throw new Error(`Phoenix orderbook ${symbol}: HTTP ${res.status}`);
    const j = (await res.json()) as { bids?: [number, number][]; asks?: [number, number][] };
    const bids = (j.bids ?? []).filter(([p, q]) => p > 0 && q > 0);
    const asks = (j.asks ?? []).filter(([p, q]) => p > 0 && q > 0);
    const mid = bids.length && asks.length ? (bids[0][0] + asks[0][0]) / 2 : null;
    return { symbol, bids, asks, mid, asOf: Date.now() };
  })();
  books.set(symbol, { at: Date.now(), book });
  book.catch(() => books.delete(symbol));
  if (books.size > 128) books.delete(books.keys().next().value as string);
  return book;
}

let sol: { at: number; price: Promise<number> } | null = null;

/** SOL mark in USD (to price network fees), cached 60 s; falls back to 150. */
export function solPrice(config: TradeConfig, fetchImpl: typeof fetch = fetch): Promise<number> {
  if (sol && Date.now() - sol.at < 60_000) return sol.price;
  const price = fetchImpl(`${config.phoenixApiUrl}/v1/market/SOL/mark-price`, { signal: AbortSignal.timeout(3_000) })
    .then((r) => (r.ok ? (r.json() as Promise<{ markPrice?: { price?: number } }>) : null))
    .then((j) => (j?.markPrice?.price && j.markPrice.price > 0 ? j.markPrice.price : 150))
    .catch(() => 150);
  sol = { at: Date.now(), price };
  return price;
}
