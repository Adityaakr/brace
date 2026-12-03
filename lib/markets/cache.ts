/**
 * A small TTL cache with LRU eviction and stale-on-error, used for upstream
 * market data. Values are the parsed, normalised objects (not raw JSON), which
 * keeps memory per entry several times smaller than caching response bodies.
 *
 * Map iteration order is insertion order, so re-inserting on read gives LRU
 * for free with O(1) get/set/evict.
 */

interface Entry<V> {
  value: V;
  /** Fresh until this time (epoch ms). */
  freshUntil: number;
  /** May be served stale (on upstream failure) until this time. */
  staleUntil: number;
}

export interface CacheGet<V> {
  value: V;
  fresh: boolean;
}

export class TtlCache<V> {
  private readonly map = new Map<string, Entry<V>>();

  constructor(
    private readonly maxEntries = 500,
    private readonly now: () => number = Date.now,
  ) {}

  get size(): number {
    return this.map.size;
  }

  /** Returns the entry if it is fresh, or stale but still within its stale window. */
  get(key: string): CacheGet<V> | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    const t = this.now();
    if (t > e.staleUntil) {
      this.map.delete(key);
      return undefined;
    }
    // Touch for LRU.
    this.map.delete(key);
    this.map.set(key, e);
    return { value: e.value, fresh: t <= e.freshUntil };
  }

  set(key: string, value: V, ttlMs: number, staleMs = ttlMs * 10): void {
    const t = this.now();
    this.map.delete(key);
    this.map.set(key, { value, freshUntil: t + ttlMs, staleUntil: t + ttlMs + staleMs });
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  delete(key: string): void {
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }
}
