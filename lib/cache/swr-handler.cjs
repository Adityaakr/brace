// The "use cache" handler: Next's own in-memory LRU, kept until `expire`
// instead of `revalidate`, so a stale entry is served at once and Next warms
// a fresh one in the background (stale-while-revalidate).
//
// Why: the built-in handler drops an entry at `revalidate`. Every page here
// renders its data after requestNow() (cacheComponents), so the first visitor
// after each 15-60 s window waited on Phoenix, the crowd sources and the
// calendar: /app's stream took 3-6 s on the live deploy, about once a minute
// for everyone. With this handler that visitor gets the last good value in
// milliseconds. Entries still leave at `expire` (each cacheLife sets one) and
// under the 50 MB LRU, and tags still invalidate exactly as before.
//
// Plain CommonJS so next.config can require.resolve it; see docs/PERF.md (10x).
"use strict";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- a cache handler is loaded by path, as CommonJS
const { createDefaultCacheHandler } = require("next/dist/server/lib/cache-handlers/default");

const MAX_BYTES = 50 * 1024 * 1024;
/** Real revalidate per key, restored on read so Next knows the entry is stale. Bounded with the LRU's churn. */
const MAX_KEYS = 20_000;

function createSwrHandler(inner = createDefaultCacheHandler(MAX_BYTES)) {
  const revalidateOf = new Map();
  return {
    async get(cacheKey, softTags) {
      const entry = await inner.get(cacheKey, softTags);
      if (!entry) return undefined;
      // A stale tag already set revalidate to -1: keep that, it forces a background refresh.
      if (entry.revalidate < 0) return entry;
      const real = revalidateOf.get(cacheKey);
      return real === undefined ? entry : { ...entry, revalidate: real };
    },
    async set(cacheKey, pendingEntry) {
      return inner.set(
        cacheKey,
        Promise.resolve(pendingEntry).then((entry) => {
          if (revalidateOf.size >= MAX_KEYS) revalidateOf.clear();
          revalidateOf.set(cacheKey, entry.revalidate);
          // The inner handler keeps an entry until this "revalidate": make it the expiry.
          return entry.expire > entry.revalidate ? { ...entry, revalidate: entry.expire } : entry;
        }),
      );
    },
    refreshTags() {
      return inner.refreshTags();
    },
    getExpiration(tags) {
      return inner.getExpiration(tags);
    },
    updateTags(tags, durations) {
      return inner.updateTags(tags, durations);
    },
  };
}

module.exports = createSwrHandler();
module.exports.createSwrHandler = createSwrHandler;
