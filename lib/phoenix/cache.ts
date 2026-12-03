/**
 * Tiny TTL memo with in-flight de-duplication. One per process: on Vercel
 * Fluid compute a warm instance serves many requests, so the 245 KB markets
 * payload is fetched and parsed once per TTL instead of once per page view,
 * and concurrent renders share a single upstream request.
 */
export interface Memo<T> {
  get(): Promise<T>;
  /** The cached value, fresh or stale, without loading. */
  peek(): T | undefined;
  /** Drop the cached value (tests, forced refresh). */
  clear(): void;
}

export function memo<T>(load: () => Promise<T>, ttlMs: number, now: () => number = Date.now): Memo<T> {
  let value: T | undefined;
  let expires = 0;
  let inflight: Promise<T> | null = null;
  return {
    async get() {
      if (value !== undefined && now() < expires) return value;
      if (inflight) return inflight;
      inflight = load()
        .then((v) => {
          value = v;
          expires = now() + ttlMs;
          return v;
        })
        .catch((err) => {
          // Serve stale on failure rather than erroring the page.
          if (value !== undefined) return value;
          throw err;
        })
        .finally(() => {
          inflight = null;
        });
      return inflight;
    },
    peek() {
      return value;
    },
    clear() {
      value = undefined;
      expires = 0;
    },
  };
}

export interface StaleOptions<T> {
  /** Serve the last good value when a reload fails with an error this accepts. */
  staleOnError?: (err: unknown) => boolean;
  /** ...but only if it was loaded at most this long ago. */
  maxStaleMs?: number;
  /** Mark a value served stale (e.g. set a flag the UI can show). */
  markStale?: (value: T) => T;
}

/** Keyed variant with a size cap (LRU by insertion), for per-wallet data. */
export function memoByKey<T>(
  load: (key: string) => Promise<T>,
  ttlMs: number,
  maxEntries = 500,
  now: () => number = Date.now,
  stale: StaleOptions<T> = {},
) {
  const { staleOnError, maxStaleMs = 0, markStale = (v: T) => v } = stale;
  const entries = new Map<string, { value?: T; loadedAt: number; expires: number; inflight?: Promise<T> }>();
  return {
    async get(key: string): Promise<T> {
      const e = entries.get(key);
      if (e?.value !== undefined && now() < e.expires) return e.value;
      if (e?.inflight) return e.inflight;
      const entry = e ?? { loadedAt: 0, expires: 0 };
      entry.inflight = load(key)
        .then((v) => {
          entry.value = v;
          entry.loadedAt = now();
          entry.expires = entry.loadedAt + ttlMs;
          return v;
        })
        .catch((err) => {
          // Upstream throttled or down: a recent good value beats an error page.
          if (entry.value !== undefined && staleOnError?.(err) && now() - entry.loadedAt <= maxStaleMs) {
            return markStale(entry.value);
          }
          throw err;
        })
        .finally(() => {
          entry.inflight = undefined;
        });
      entries.delete(key);
      entries.set(key, entry);
      while (entries.size > maxEntries) entries.delete(entries.keys().next().value as string);
      return entry.inflight;
    },
    clear() {
      entries.clear();
    },
    get size() {
      return entries.size;
    },
  };
}
