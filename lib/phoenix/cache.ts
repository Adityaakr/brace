/**
 * Tiny TTL memo with in-flight de-duplication. One per process: on Vercel
 * Fluid compute a warm instance serves many requests, so the 245 KB markets
 * payload is fetched and parsed once per TTL instead of once per page view,
 * and concurrent renders share a single upstream request.
 */
export interface Memo<T> {
  get(): Promise<T>;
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
    clear() {
      value = undefined;
      expires = 0;
    },
  };
}

/** Keyed variant with a size cap (LRU by insertion), for per-wallet data. */
export function memoByKey<T>(
  load: (key: string) => Promise<T>,
  ttlMs: number,
  maxEntries = 500,
  now: () => number = Date.now,
) {
  const entries = new Map<string, { value?: T; expires: number; inflight?: Promise<T> }>();
  return {
    async get(key: string): Promise<T> {
      const e = entries.get(key);
      if (e?.value !== undefined && now() < e.expires) return e.value;
      if (e?.inflight) return e.inflight;
      const entry = e ?? { expires: 0 };
      entry.inflight = load(key)
        .then((v) => {
          entry.value = v;
          entry.expires = now() + ttlMs;
          return v;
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
