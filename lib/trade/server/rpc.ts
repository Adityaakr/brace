/**
 * Minimal Solana JSON-RPC client for the trade path.
 *
 * Why not a full SDK client: we need exactly six methods, per-call metrics
 * (RPC calls per action is a tracked number), short-lived caches for the two
 * reads every build repeats (blockhash, priority fees) and retry with backoff
 * on 429/5xx. Plain fetch keeps it small and keeps connection reuse to
 * undici's keep-alive pool.
 */

export interface RpcMetrics {
  calls: number;
}

export class RpcError extends Error {
  constructor(
    message: string,
    readonly code: number | null,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = "RpcError";
  }
}

/** Per-call overrides: a deadline-bound caller (the relay) caps time and skips retries. */
export interface CallOptions {
  /** Abort one attempt after this long (default 10 s). */
  timeoutMs?: number;
  /** Retries on 429/5xx/network errors (default 3). */
  retries?: number;
}

export interface RpcClient {
  call<T>(method: string, params: unknown[], metrics?: RpcMetrics, opts?: CallOptions): Promise<T>;
  latestBlockhash(metrics?: RpcMetrics): Promise<{ blockhash: string; lastValidBlockHeight: bigint }>;
  priorityFee(accounts: string[], floor: number, ceiling: number, metrics?: RpcMetrics): Promise<number>;
}

const RETRIES = 3;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Cached<T> {
  value: T;
  at: number;
}

/** In-flight dedupe + TTL cache: concurrent builds share one RPC round trip. */
function memo<T>(ttlMs: number) {
  const cache = new Map<string, Cached<T>>();
  const inflight = new Map<string, Promise<T>>();
  return async (key: string, load: () => Promise<T>): Promise<T> => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const pending = inflight.get(key);
    if (pending) return pending;
    const p = load()
      .then((value) => {
        cache.set(key, { value, at: Date.now() });
        if (cache.size > 256) cache.delete(cache.keys().next().value as string);
        return value;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  };
}

export function createRpc(url: string, fetchImpl: typeof fetch = fetch): RpcClient {
  let id = 0;

  async function call<T>(method: string, params: unknown[], metrics?: RpcMetrics, opts: CallOptions = {}): Promise<T> {
    const retries = opts.retries ?? RETRIES;
    let lastErr: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (metrics) metrics.calls++;
      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
        });
        if (res.status === 429 || res.status >= 500) {
          const retryAfter = Number(res.headers.get("retry-after"));
          lastErr = new RpcError(`RPC ${method} HTTP ${res.status}`, res.status);
          if (attempt < retries) {
            await sleep(
              Number.isFinite(retryAfter) && retryAfter > 0
                ? Math.min(retryAfter * 1000, 5_000)
                : 150 * 2 ** attempt + Math.random() * 100,
            );
            continue;
          }
          throw lastErr;
        }
        const body = (await res.json()) as { result?: T; error?: { code: number; message: string; data?: unknown } };
        if (body.error) throw new RpcError(body.error.message, body.error.code, body.error.data);
        return body.result as T;
      } catch (e) {
        if (e instanceof RpcError && e.code !== null && e.code !== 429 && e.code < 500) throw e;
        lastErr = e;
        if (attempt < retries) {
          await sleep(150 * 2 ** attempt + Math.random() * 100);
          continue;
        }
      }
    }
    throw lastErr instanceof Error ? lastErr : new RpcError(`RPC ${method} failed`, null);
  }

  // A blockhash is valid for ~60-90 s; reuse one for 10 s across builds.
  const blockhashMemo = memo<{ blockhash: string; lastValidBlockHeight: bigint }>(10_000);
  const feeMemo = memo<number[]>(10_000);

  return {
    call,
    latestBlockhash(metrics) {
      return blockhashMemo("confirmed", async () => {
        const r = await call<{ value: { blockhash: string; lastValidBlockHeight: number } }>(
          "getLatestBlockhash",
          [{ commitment: "confirmed" }],
          metrics,
        );
        return { blockhash: r.value.blockhash, lastValidBlockHeight: BigInt(r.value.lastValidBlockHeight) };
      });
    },
    async priorityFee(accounts, floor, ceiling, metrics) {
      const key = [...accounts].sort().join(",");
      let fees: number[];
      try {
        fees = await feeMemo(key, async () => {
          const r = await call<{ slot: number; prioritizationFee: number }[]>(
            "getRecentPrioritizationFees",
            [accounts],
            metrics,
          );
          return r.map((x) => x.prioritizationFee).filter((x) => x > 0);
        });
      } catch {
        return floor; // fee estimation is best-effort; never block a protective order on it
      }
      return clampFee(percentile(fees, 0.75), floor, ceiling);
    },
  };
}

export function percentile(xs: number[], q: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

export function clampFee(fee: number, floor: number, ceiling: number): number {
  return Math.round(Math.min(ceiling, Math.max(floor, fee)));
}
