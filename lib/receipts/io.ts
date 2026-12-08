/**
 * Small, dependency-free I/O layer for the receipts pipeline.
 *
 * Every outbound call goes through `fetchJson`, which adds a timeout, retries
 * with jittered exponential backoff (network resets, 429, 5xx), honours
 * `Retry-After`, and records per-host call counts, bytes and latency in an
 * `IoStats` object so cron runs can report exactly what they cost.
 */

export interface IoStats {
  calls: number;
  retries: number;
  failures: number;
  bytes: number;
  ms: number;
  byHost: Record<string, number>;
}

export function newIoStats(): IoStats {
  return { calls: 0, retries: 0, failures: 0, bytes: 0, ms: 0, byHost: {} };
}

export function mergeIoStats(into: IoStats, from: IoStats): IoStats {
  into.calls += from.calls;
  into.retries += from.retries;
  into.failures += from.failures;
  into.bytes += from.bytes;
  into.ms += from.ms;
  for (const [h, n] of Object.entries(from.byHost)) into.byHost[h] = (into.byHost[h] ?? 0) + n;
  return into;
}

export class HttpError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(`HTTP ${status} for ${redact(url)}: ${body.slice(0, 200)}`);
    this.name = "HttpError";
  }
}

export interface FetchJsonOptions {
  /** Per-attempt timeout. */
  timeoutMs?: number;
  /** Extra attempts after the first. */
  retries?: number;
  /** Base backoff; attempt n waits base * 2^n plus jitter. */
  backoffMs?: number;
  init?: RequestInit & { next?: { revalidate?: number | false; tags?: string[] } };
  stats?: IoStats;
  /** Injected for tests. */
  fetchImpl?: typeof fetch;
  /** Injected for tests so retries do not really sleep. */
  sleep?: (ms: number) => Promise<void>;
  /** Rate limiter shared by every call to this host; defaults per host. null disables. */
  limiter?: HostLimiter | null;
  /**
   * "high" for a read one visitor is waiting on that no shared cache can serve
   * (their trader state): it takes the host's next token ahead of cache fills.
   */
  priority?: "high" | "normal";
}

/**
 * Token bucket shared by every request to one host. On a 429 the whole host
 * is paused for the server's Retry-After, so concurrent workers wait together
 * instead of each burning its retries.
 */
export class HostLimiter {
  private tokens: number;
  private last: number;
  private pausedUntil = 0;
  /** High-priority callers waiting for a token; normal callers yield to them. */
  private high = 0;
  constructor(
    readonly ratePerSec: number,
    readonly burst: number,
    private readonly sleep: (ms: number) => Promise<void> = realSleep,
    private readonly clock: () => number = Date.now,
  ) {
    this.tokens = burst;
    this.last = clock();
  }
  /**
   * Wait for a token. A "high" caller (a visitor's own trader state) is served
   * before any "normal" one (markets, stats, candles filling shared caches):
   * a normal caller holds back while a high one waits, so under a burst of
   * cache fills a wallet page reads its account in one token's time instead
   * of queuing behind all of them (the mobile Neutralize e2e timing out on a
   * fresh server was exactly that queue).
   */
  async acquire(priority: "high" | "normal" = "normal"): Promise<void> {
    const high = priority === "high";
    if (high) this.high++;
    try {
      for (;;) {
        const now = this.clock();
        if (now < this.pausedUntil) {
          await this.sleep(this.pausedUntil - now);
          continue;
        }
        this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.ratePerSec);
        this.last = now;
        if (this.tokens >= 1 && (high || this.high === 0)) {
          this.tokens -= 1;
          return;
        }
        const refill = Math.ceil((Math.max(0, 1 - this.tokens) / this.ratePerSec) * 1000);
        // A normal caller yielding to a waiting high one re-checks after the next token's time.
        await this.sleep(Math.max(refill, high ? 0 : Math.ceil(1000 / this.ratePerSec)) || 1);
      }
    } finally {
      if (high) this.high--;
    }
  }
  pause(ms: number) {
    this.pausedUntil = Math.max(this.pausedUntil, this.clock() + ms);
    this.tokens = 0;
  }
}

/**
 * Measured limits (docs/PERF.md, docs/PHOENIX.md): Phoenix's public API is
 * behind a CloudFront rate rule that varies with recent traffic: 12 parallel
 * calls passed on a quiet IP (Dec 3), while a busy one got 429 after ~4 quick
 * calls (research report), always with Retry-After: 2. Burst 6 covers a cold
 * instance's markets + stats + trader-state calls; a 429 pauses the host.
 * Kalshi resets connections under parallel bursts.
 */
export const HOST_LIMITS: Record<string, { ratePerSec: number; burst: number }> = {
  "perp-api.phoenix.trade": { ratePerSec: 1.5, burst: 6 },
  "api.elections.kalshi.com": { ratePerSec: 4, burst: 4 },
  "api.mainnet-beta.solana.com": { ratePerSec: 4, burst: 8 },
};

const limiters = new Map<string, HostLimiter>();

export function limiterFor(host: string): HostLimiter | null {
  const cfg = HOST_LIMITS[host];
  if (!cfg) return null;
  let l = limiters.get(host);
  if (!l) {
    l = new HostLimiter(cfg.ratePerSec, cfg.burst);
    limiters.set(host, l);
  }
  return l;
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

export const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** GET/POST a URL and parse JSON, with timeout, retries and accounting. */
export async function fetchJson<T>(url: string, opts: FetchJsonOptions = {}): Promise<T> {
  const {
    timeoutMs = 8_000,
    retries = 4,
    backoffMs = 250,
    init,
    stats,
    fetchImpl = fetch,
    sleep = realSleep,
  } = opts;
  const host = safeHost(url);
  const limiter = opts.limiter === undefined ? (opts.fetchImpl ? null : limiterFor(host)) : opts.limiter;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0 && stats) stats.retries++;
    const started = performance.now();
    if (stats) {
      stats.calls++;
      stats.byHost[host] = (stats.byHost[host] ?? 0) + 1;
    }
    let retryAfterMs = 0;
    if (limiter) await limiter.acquire(opts.priority);
    try {
      const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      const text = await res.text();
      if (stats) {
        stats.bytes += text.length;
        stats.ms += performance.now() - started;
      }
      if (res.ok) return JSON.parse(text) as T;
      lastErr = new HttpError(url, res.status, text);
      if (!RETRYABLE.has(res.status)) break;
      retryAfterMs = parseRetryAfter(res.headers.get("retry-after"));
      if (res.status === 429 && limiter) limiter.pause(retryAfterMs || 2_000);
    } catch (err) {
      if (stats) stats.ms += performance.now() - started;
      if (err instanceof SyntaxError) {
        lastErr = err;
        break;
      }
      lastErr = err;
    }
    // A paused limiter already makes the next attempt wait for Retry-After.
    if (attempt < retries && !(limiter && lastErr instanceof HttpError && lastErr.status === 429)) {
      const backoff = backoffMs * 2 ** attempt;
      await sleep(Math.max(retryAfterMs, backoff + Math.random() * backoff * 0.5));
    }
  }
  if (stats) stats.failures++;
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

function parseRetryAfter(v: string | null): number {
  if (!v) return 0;
  const s = Number(v);
  if (Number.isFinite(s)) return Math.min(s * 1000, 10_000);
  const t = Date.parse(v);
  return Number.isFinite(t) ? Math.min(Math.max(t - Date.now(), 0), 10_000) : 0;
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "invalid";
  }
}

/** Strip query strings that might carry tokens before logging a URL. */
export function redact(url: string): string {
  const i = url.indexOf("?");
  return i < 0 ? url : url.slice(0, i);
}

/**
 * Map over `items` with at most `limit` promises in flight. Results keep input
 * order. Rejections are captured per item instead of failing the batch, so one
 * bad wallet never sinks a snapshot.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<Array<{ ok: true; value: R } | { ok: false; error: unknown }>> {
  const out = new Array<{ ok: true; value: R } | { ok: false; error: unknown }>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = { ok: true, value: await fn(items[i] as T, i) };
      } catch (error) {
        out[i] = { ok: false, error };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}
