/**
 * The server-side World client. One instance per server process holds the
 * key and talks to World's three documented hosts:
 *
 *   Metadata  {apiUrl}/api/v1/event/{ticker}?withNestedMarkets=true
 *             {apiUrl}/api/v1/event/{ticker}/percentage-history?startTs&endTs&resolution
 *             {apiUrl}/api/v1/events?seriesTicker&status&withNestedMarkets
 *             {apiUrl}/api/v1/market/{ticker}/orderbook
 *             {apiUrl}/api/v1/market/{ticker}/percentage-history?startTs&endTs&resolution
 *             {apiUrl}/api/v1/trades/by-market/{ticker}?limit
 *             {apiUrl}/api/v1/positions?wallet=
 *   Order     {quoteUrl}/order?inputMint&outputMint&amount[&userPublicKey]…
 *   Lander    {landerUrl}  JSON-RPC sendTransaction (adds World's co-signature)
 *
 * Reads go through the shared HttpClient (TTL cache, request coalescing,
 * retries with backoff, circuit breaker, stale-on-error). Orders and Lander
 * submissions are never cached and keep World's error `code`, because the
 * ticket shows the refusal ("route_not_found", "wallet_restricted") in words.
 *
 * Without WORLD_API_KEY every call fails fast with code "unavailable" and no
 * network: World answers 403 to keyless requests on every host.
 *
 * Server only: import it from route handlers and server modules, never from a
 * client component (it reads WORLD_API_KEY).
 */
import { HttpClient, UpstreamError } from "@/lib/markets/http";
import { counters, type Meter } from "@/lib/markets/metrics";
import { CASH_MINT, TOKEN_DECIMALS, USDC_MINT, worldConfig, type WorldConfig } from "./config";
import {
  parseError,
  parseEvent,
  parseEventHistory,
  parseEvents,
  parseMarket,
  parseOrder,
  parseOrderbook,
  parsePositions,
  type OrderQuote,
  type TopOfBook,
} from "./parse";
import { parseBook, parsePercentHistory, parseTrades, type BookTop, type MarketTrade, type Point } from "./market";
import type { WorldEvent, WorldHistory, WorldMarket, WorldPosition } from "./types";
import { boardFrom, ROUND_WINDOWS, roundSeries, type UpDownBoard } from "./updown";

export type WorldErrorCode =
  | "unavailable"
  | "restricted"
  | "no-route"
  | "price-impact"
  | "bad-request"
  | "not-found"
  | "auth"
  | "rate-limited"
  | "upstream"
  | "send-failed";

export class WorldError extends Error {
  constructor(
    readonly code: WorldErrorCode,
    message: string,
    readonly status: number,
    readonly upstreamCode?: string,
  ) {
    super(message);
    this.name = "WorldError";
  }
}

/** World's order refusals, said plainly. */
const ORDER_CODES: Record<string, [WorldErrorCode, string]> = {
  wallet_restricted: ["restricted", "World does not accept orders from this wallet or region."],
  unverified_wallet_not_allowed: ["restricted", "World needs this wallet verified before it can trade."],
  route_not_found: ["no-route", "No World liquidity for this size right now."],
  zero_out_amount: ["no-route", "That amount buys nothing at World's current price."],
  requested_input_amount_is_zero: ["bad-request", "The hedge amount rounds to zero."],
  price_impact_too_high: ["price-impact", "This size would move World's price too far; try a smaller hedge."],
  leg_price_at_limit: ["price-impact", "World's price is at its limit for this outcome."],
  invalid_user_public_key: ["bad-request", "That wallet address is not valid."],
};

export interface OrderParams {
  outputMint: string;
  /** USD to spend (USDC unless inputMint says otherwise). */
  spendUsd: number;
  inputMint?: string;
  userPublicKey?: string;
  slippageBps?: number;
}

export interface WorldClientOptions {
  config?: WorldConfig;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class WorldClient {
  readonly config: WorldConfig;
  private readonly meta: HttpClient;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(opts: WorldClientOptions = {}) {
    this.config = opts.config ?? worldConfig();
    this.fetchImpl = opts.fetchImpl ?? ((...a) => fetch(...a));
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.meta = new HttpClient({ host: "world", fetchImpl: this.fetchImpl, now: opts.now, sleep: opts.sleep, timeoutMs: 5000 });
  }

  get configured(): boolean {
    return this.config.configured;
  }

  /** True while World keeps failing (circuit open). */
  get down(): boolean {
    return this.meta.down;
  }

  private headers(): Record<string, string> {
    return this.config.apiKey ? { "x-api-key": this.config.apiKey } : {};
  }

  private need(): void {
    if (!this.config.configured) throw new WorldError("unavailable", this.config.reason ?? "World quotes unavailable.", 503);
  }

  private async read<T>(path: string, parse: (raw: unknown) => T, ttlMs: number, meter?: Meter, staleMs = 10 * 60_000): Promise<T> {
    this.need();
    try {
      return await this.meta.json({ url: `${this.config.apiUrl}${path}`, headers: this.headers(), ttlMs, staleMs, parse, meter });
    } catch (err) {
      throw toWorldError(err);
    }
  }

  /** One event with its outcome markets, macro brackets ordered dovish → hawkish. */
  event(ticker: string, meter?: Meter): Promise<WorldEvent> {
    return this.read(`/api/v1/event/${encodeURIComponent(ticker)}?withNestedMarkets=true`, (r) => parseEvent(r), 10_000, meter);
  }

  /** Active events in a series, e.g. the hourly SOL Up/Down rounds (WXSOL60M). */
  seriesEvents(seriesTicker: string, meter?: Meter): Promise<WorldEvent[]> {
    const q = new URLSearchParams({ seriesTicker, status: "active", withNestedMarkets: "true", limit: "50" });
    return this.read(`/api/v1/events?${q}`, parseEvents, 15_000, meter);
  }

  /**
   * Every active event in one of World's categories ("economics", "crypto",
   * "finance"), with its markets, for the crowd strip. Cached 30 s and shared
   * by every page on this instance. No stale fallback: a failing World shows
   * as unavailable instead of an old number with no age on it.
   */
  categoryEvents(category: string, meter?: Meter): Promise<WorldEvent[]> {
    const q = new URLSearchParams({ category, status: "active", withNestedMarkets: "true", limit: "100" });
    return this.read(`/api/v1/events?${q}`, parseEvents, 30_000, meter, 0);
  }

  /** YES-probability history per market (event chart), resolution in minutes. */
  history(ticker: string, startMs: number, endMs: number, resolutionMin = 60, meter?: Meter): Promise<WorldHistory> {
    const q = new URLSearchParams({
      startTs: String(Math.floor(startMs / 1000)),
      endTs: String(Math.floor(endMs / 1000)),
      resolution: String(resolutionMin),
      maxMarkets: "8",
    });
    // Bucket the cache key to the resolution so concurrent page loads share one read.
    return this.read(`/api/v1/event/${encodeURIComponent(ticker)}/percentage-history?${q}`, parseEventHistory, 60_000, meter);
  }

  /** One market by ticker (an Up/Down round, a Fed bracket). */
  market(ticker: string, meter?: Meter): Promise<WorldMarket> {
    return this.read(`/api/v1/market/${encodeURIComponent(ticker)}`, parseMarket, 3_000, meter, 30_000);
  }

  /**
   * The open Up/Down round in each window (5 min, 15 min, 1 hour) for an
   * asset: three listings read in parallel, each cached 4 s and shared by
   * every page and route on this instance. A window World is not answering
   * for is left out rather than failing the board.
   */
  async rounds(asset: string, now = Date.now(), meter?: Meter): Promise<UpDownBoard> {
    this.need();
    const settled = await Promise.allSettled(
      ROUND_WINDOWS.map(async (windowMin) => {
        const q = new URLSearchParams({ seriesTicker: roundSeries(asset, windowMin), status: "active", withNestedMarkets: "true", limit: "4" });
        return { windowMin, events: await this.read(`/api/v1/events?${q}`, parseEvents, 4_000, meter, 60_000) };
      }),
    );
    const reads = settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    if (!reads.length) throw (settled[0] as PromiseRejectedResult).reason;
    return boardFrom(asset.toUpperCase(), reads, now);
  }

  orderbook(marketTicker: string, meter?: Meter): Promise<TopOfBook> {
    return this.read(`/api/v1/market/${encodeURIComponent(marketTicker)}/orderbook`, parseOrderbook, 2_000, meter, 15_000);
  }

  /** Both outcomes' top of book, with sizes and the snapshot time. */
  book(marketTicker: string, meter?: Meter): Promise<{ yes: BookTop | null; no: BookTop | null }> {
    return this.read(`/api/v1/market/${encodeURIComponent(marketTicker)}/orderbook`, parseBook, 2_000, meter, 15_000);
  }

  /** Recent on-chain fills on one market, newest first (redemptions left out). */
  trades(marketTicker: string, mints: { yes: string | null; no: string | null }, limit = 40, meter?: Meter): Promise<MarketTrade[]> {
    const q = new URLSearchParams({ limit: String(Math.max(1, Math.min(250, limit))) });
    return this.read(`/api/v1/trades/by-market/${encodeURIComponent(marketTicker)}?${q}`, (r) => parseTrades(r, mints), 4_000, meter, 60_000);
  }

  /**
   * One market's YES probability per `resolutionSec` bucket, rebuilt by World
   * from both books. The window is aligned to the bucket so viewers of the
   * same market share one read.
   */
  marketHistory(marketTicker: string, startMs: number, endMs: number, resolutionSec: number, meter?: Meter): Promise<Point[]> {
    const step = Math.max(1, Math.round(resolutionSec)) * 1000;
    const q = new URLSearchParams({
      startTs: String(Math.floor(Math.floor(startMs / step) * step / 1000)),
      endTs: String(Math.floor(Math.ceil(endMs / step) * step / 1000)),
      resolution: String(Math.max(1, Math.round(resolutionSec))),
    });
    return this.read(`/api/v1/market/${encodeURIComponent(marketTicker)}/percentage-history?${q}`, parsePercentHistory, Math.min(30_000, step), meter, 60_000);
  }

  /** The latest settled events of a series (past Up/Down rounds), newest first. */
  finalizedEvents(seriesTicker: string, limit = 8, meter?: Meter): Promise<WorldEvent[]> {
    const q = new URLSearchParams({ seriesTicker, status: "finalized", withNestedMarkets: "true", limit: String(limit) });
    return this.read(`/api/v1/events?${q}`, parseEvents, 20_000, meter, 120_000);
  }

  positions(wallet: string, meter?: Meter): Promise<WorldPosition[]> {
    return this.read(`/api/v1/positions?${new URLSearchParams({ wallet })}`, parsePositions, 10_000, meter, 60_000);
  }

  /**
   * Price an order on World's Order API. Without `userPublicKey` it is a quote
   * only; with it the response carries an unsigned transaction for that wallet.
   */
  async order(p: OrderParams, meter?: Meter): Promise<OrderQuote> {
    this.need();
    const inputMint = p.inputMint ?? USDC_MINT;
    const decimals = inputMint === USDC_MINT || inputMint === CASH_MINT ? TOKEN_DECIMALS : TOKEN_DECIMALS;
    const amount = Math.round(p.spendUsd * decimals);
    if (!(amount > 0)) throw new WorldError("bad-request", "The hedge amount rounds to zero.", 400, "requested_input_amount_is_zero");
    const q = new URLSearchParams({
      inputMint,
      outputMint: p.outputMint,
      amount: String(amount),
      slippageBps: String(p.slippageBps ?? 100),
      dynamicComputeUnitLimit: "true",
      prioritizationFeeLamports: "auto",
      transactionVersion: "v0",
    });
    if (p.userPublicKey) q.set("userPublicKey", p.userPublicKey);
    if (this.config.feeAccount && this.config.feeScale > 0) {
      q.set("platformFeeScale", String(this.config.feeScale));
      q.set("feeAccount", this.config.feeAccount);
    }
    const text = await this.raw(`${this.config.quoteUrl}/order?${q}`, { method: "GET" }, meter, 1);
    try {
      return parseOrder(JSON.parse(text), decimals);
    } catch (err) {
      throw new WorldError("upstream", `World's quote was unreadable: ${err instanceof Error ? err.message : String(err)}`, 502);
    }
  }

  /**
   * Send a wallet-signed transaction to Lander, which adds World's signature
   * and forwards it. Per World's docs: base64, skipPreflight. Re-sending the
   * same signed bytes is idempotent (same signature), so 5xx are retried.
   */
  async land(signedBase64: string, meter?: Meter): Promise<string> {
    this.need();
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "sendTransaction",
      params: [signedBase64, { encoding: "base64", skipPreflight: true, maxRetries: 2 }],
    };
    const text = await this.raw(
      this.config.landerUrl,
      { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } },
      meter,
      2,
    );
    let o: { result?: unknown; error?: { message?: string; code?: unknown } };
    try {
      o = JSON.parse(text);
    } catch {
      throw new WorldError("send-failed", "Lander answered with something that is not JSON.", 502);
    }
    if (o.error) throw new WorldError("send-failed", `World's Lander refused the transaction: ${String(o.error.message ?? JSON.stringify(o.error)).slice(0, 200)}`, 502, "send_failed");
    if (typeof o.result !== "string" || !o.result) throw new WorldError("send-failed", "Lander returned no signature.", 502, "send_failed");
    return o.result;
  }

  /** Uncached request that keeps World's error code. Retries 429/5xx/network only. */
  private async raw(url: string, init: RequestInit, meter: Meter | undefined, retries: number): Promise<string> {
    const c = counters("world");
    let last: WorldError | null = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) {
        c.retries++;
        await this.sleep(200 * 2 ** (attempt - 1) + Math.random() * 100);
      }
      c.calls++;
      if (meter) meter.upstreamCalls++;
      const t0 = performance.now();
      let res: Response;
      let text: string;
      try {
        res = await this.fetchImpl(url, {
          ...init,
          headers: { accept: "application/json", ...(init.headers as Record<string, string>), ...this.headers() },
          signal: AbortSignal.timeout(8000),
        });
        text = await res.text();
      } catch (err) {
        c.failures++;
        last = new WorldError("upstream", `World is not answering: ${err instanceof Error ? err.message : String(err)}`, 503);
        continue;
      } finally {
        c.ms += performance.now() - t0;
      }
      c.bytes += text.length;
      if (meter) meter.bytes += text.length;
      if (res.ok) return text;
      const e = fromStatus(res.status, text);
      if (res.status === 429 || res.status >= 500) {
        c.failures++;
        last = e;
        continue;
      }
      throw e;
    }
    throw last ?? new WorldError("upstream", "World is not answering.", 503);
  }
}

function fromStatus(status: number, text: string): WorldError {
  const { code, msg } = parseError(text);
  const mapped = ORDER_CODES[code];
  if (mapped) return new WorldError(mapped[0], mapped[1], status === 403 ? 403 : 409, code);
  if (status === 401 || status === 403) return new WorldError("auth", "World refused Brace's API key.", 503, code);
  if (status === 404) return new WorldError("not-found", "World does not list that.", 404, code);
  if (status === 429) return new WorldError("rate-limited", "World is rate-limiting Brace; try again in a moment.", 503, code);
  if (status >= 500) return new WorldError("upstream", "World is having trouble right now.", 503, code);
  return new WorldError("bad-request", msg ? `World refused the order: ${msg.slice(0, 160)}` : "World refused the order.", 400, code);
}

function toWorldError(err: unknown): WorldError {
  if (err instanceof WorldError) return err;
  if (err instanceof UpstreamError) {
    const body = /^\S+ \d+: (.*)$/s.exec(err.message)?.[1] ?? "";
    if (err.status !== null) return fromStatus(err.status, body);
    return new WorldError("upstream", "World is not answering right now.", 503);
  }
  return new WorldError("upstream", err instanceof Error ? err.message : String(err), 503);
}

let shared: WorldClient | null = null;

/** The process-wide World client (shared caches and breaker across requests). */
export function world(): WorldClient {
  shared ??= new WorldClient();
  return shared;
}

/** Test hook. */
export function setWorldForTests(c: WorldClient | null): void {
  shared = c;
}
