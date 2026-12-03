/**
 * Resilient JSON reads for venue APIs.
 *
 * Every upstream read goes through `HttpClient.json`, which layers, in order:
 *   1. a fresh-cache hit (no IO),
 *   2. request coalescing: concurrent callers for the same key share one fetch,
 *   3. a per-host circuit breaker that stops hammering a failing venue,
 *   4. timeout + bounded retries with jittered exponential backoff that honour
 *      Retry-After on 429/503,
 *   5. stale-on-error: if the upstream fails, a stale cached value is served
 *      (flagged) rather than an error.
 * Responses are parsed into normalised objects before caching, so the cache
 * holds the small shape the app uses, not raw bodies.
 */
import { TtlCache } from "./cache";
import { counters, type Meter } from "./metrics";

export class UpstreamError extends Error {
  constructor(
    message: string,
    readonly host: string,
    readonly status: number | null,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "UpstreamError";
  }
}

export interface JsonRequest<T> {
  url: string;
  /** Cache key; defaults to the URL. */
  key?: string;
  headers?: Record<string, string>;
  method?: "GET" | "POST";
  body?: unknown;
  /** Fresh lifetime; 0 disables caching (still coalesced). */
  ttlMs: number;
  /** Optional per-value lifetime (e.g. cache a not-yet-open market until it opens). */
  ttlFor?: (value: T) => number;
  /** How long past freshness a value may be served if the upstream fails. */
  staleMs?: number;
  parse: (raw: unknown) => T;
  meter?: Meter;
}

export interface HttpClientOptions {
  host: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retries?: number;
  baseBackoffMs?: number;
  maxEntries?: number;
  /** Consecutive failures that open the breaker. */
  breakerThreshold?: number;
  breakerCooldownMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class HttpClient {
  readonly host: string;
  private readonly cache: TtlCache<unknown>;
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly baseBackoffMs: number;
  private readonly breakerThreshold: number;
  private readonly breakerCooldownMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private consecutiveFailures = 0;
  private openUntil = 0;

  constructor(opts: HttpClientOptions) {
    this.host = opts.host;
    this.fetchImpl = opts.fetchImpl ?? ((...a) => fetch(...a));
    this.timeoutMs = opts.timeoutMs ?? 4000;
    this.retries = opts.retries ?? 2;
    this.baseBackoffMs = opts.baseBackoffMs ?? 150;
    this.breakerThreshold = opts.breakerThreshold ?? 5;
    this.breakerCooldownMs = opts.breakerCooldownMs ?? 30_000;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? defaultSleep;
    this.cache = new TtlCache(opts.maxEntries ?? 500, this.now);
  }

  /** True while the breaker is open (recent repeated failures). */
  get down(): boolean {
    return this.now() < this.openUntil;
  }

  clear(): void {
    this.cache.clear();
    this.inflight.clear();
    this.consecutiveFailures = 0;
    this.openUntil = 0;
  }

  async json<T>(req: JsonRequest<T>): Promise<T> {
    const key = req.key ?? `${req.method ?? "GET"} ${req.url}`;
    const c = counters(this.host);
    const cached = req.ttlMs > 0 ? (this.cache.get(key) as { value: T; fresh: boolean } | undefined) : undefined;
    if (cached?.fresh) {
      c.cacheHits++;
      if (req.meter) req.meter.cacheHits++;
      return cached.value;
    }
    const pending = this.inflight.get(key) as Promise<T> | undefined;
    if (pending) {
      c.coalesced++;
      if (req.meter) req.meter.cacheHits++;
      return pending;
    }
    if (this.down) {
      if (cached) {
        c.staleServed++;
        return cached.value;
      }
      throw new UpstreamError(`${this.host} is cooling down after repeated failures`, this.host, null, true);
    }
    const p = this.fetchWithRetry(req)
      .then((value) => {
        const ttl = req.ttlFor ? req.ttlFor(value) : req.ttlMs;
        if (ttl > 0) this.cache.set(key, value, ttl, req.staleMs);
        return value;
      })
      .catch((err: unknown) => {
        if (cached) {
          c.staleServed++;
          return cached.value;
        }
        throw err;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private async fetchWithRetry<T>(req: JsonRequest<T>): Promise<T> {
    const c = counters(this.host);
    let lastErr: unknown;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      if (attempt > 0) c.retries++;
      const t0 = performance.now();
      try {
        c.calls++;
        if (req.meter) req.meter.upstreamCalls++;
        const res = await this.fetchImpl(req.url, {
          method: req.method ?? "GET",
          headers: {
            accept: "application/json",
            ...(req.body !== undefined ? { "content-type": "application/json" } : {}),
            ...req.headers,
          },
          body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        const text = await res.text();
        c.ms += performance.now() - t0;
        c.bytes += text.length;
        if (req.meter) req.meter.bytes += text.length;
        if (!res.ok) {
          const retryable = res.status === 429 || res.status >= 500;
          const err = new UpstreamError(
            `${this.host} ${res.status}: ${text.slice(0, 200)}`,
            this.host,
            res.status,
            retryable,
          );
          if (!retryable || attempt === this.retries) throw err;
          lastErr = err;
          await this.sleep(this.backoff(attempt, res.headers.get("retry-after")));
          continue;
        }
        this.consecutiveFailures = 0;
        let value: T;
        try {
          value = req.parse(JSON.parse(text));
        } catch (err) {
          // The venue answered but not in the shape we expect: retrying won't help.
          throw new UpstreamError(
            `${this.host} returned an unexpected body: ${err instanceof Error ? err.message : String(err)}`,
            this.host,
            res.status,
            false,
          );
        }
        return value;
      } catch (err) {
        if (err instanceof UpstreamError && !err.retryable) {
          // 4xx and bad bodies are answers, not outages: don't trip the breaker.
          c.failures++;
          throw err;
        }
        lastErr = err;
        if (attempt === this.retries) break;
        await this.sleep(this.backoff(attempt, null));
      }
    }
    c.failures++;
    this.consecutiveFailures++;
    if (this.consecutiveFailures >= this.breakerThreshold) {
      this.openUntil = this.now() + this.breakerCooldownMs;
      this.consecutiveFailures = 0;
    }
    if (lastErr instanceof UpstreamError) throw lastErr;
    throw new UpstreamError(
      `${this.host} request failed: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
      this.host,
      null,
      true,
    );
  }

  private backoff(attempt: number, retryAfter: string | null): number {
    if (retryAfter) {
      const s = Number(retryAfter);
      if (Number.isFinite(s)) return Math.min(s * 1000, 5000);
    }
    const base = this.baseBackoffMs * 2 ** attempt;
    return base + Math.random() * base;
  }
}

/** Run `fn` over `items` with at most `limit` in flight; results keep input order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}
