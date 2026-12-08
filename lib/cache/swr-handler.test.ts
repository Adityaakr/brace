import { describe, expect, it } from "vitest";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createSwrHandler } = require("./swr-handler.cjs") as { createSwrHandler: (inner?: unknown) => Handler };

interface Entry {
  value: ReadableStream<Uint8Array>;
  tags: string[];
  stale: number;
  timestamp: number;
  expire: number;
  revalidate: number;
}
interface Handler {
  get(k: string, soft: string[]): Promise<Entry | undefined>;
  set(k: string, p: Promise<Entry>): Promise<void>;
}

const bytes = (s: string) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(s));
      c.close();
    },
  });

/** A stand-in for Next's LRU that, like it, drops an entry once `revalidate` seconds have passed. */
function fakeInner(now: () => number) {
  const store = new Map<string, Omit<Entry, "value"> & { text: string }>();
  return {
    async get(k: string) {
      const e = store.get(k);
      if (!e || now() > e.timestamp + e.revalidate * 1000) return undefined;
      return { ...e, value: bytes(e.text) };
    },
    async set(k: string, p: Promise<Entry>) {
      const e = await p;
      store.set(k, { ...e, text: await new Response(e.value).text() });
    },
    refreshTags: async () => {},
    getExpiration: async () => 0,
    updateTags: async () => {},
  };
}

describe("use cache handler: stale-while-revalidate", () => {
  it("keeps an entry past revalidate until expire, and reports its real revalidate so Next refreshes it", async () => {
    let t = 1_000_000;
    const h = createSwrHandler(fakeInner(() => t));
    await h.set("k", Promise.resolve({ value: bytes("v1"), tags: [], stale: 30, timestamp: t, expire: 600, revalidate: 15 }));
    t += 20_000; // past revalidate (15 s), inside expire (600 s)
    const e = await h.get("k", []);
    expect(e).toBeDefined();
    expect(e!.revalidate).toBe(15);
    expect(await new Response(e!.value).text()).toBe("v1");
    t += 700_000; // past expire
    expect(await h.get("k", [])).toBeUndefined();
  });

  it("leaves entries whose expire is not past revalidate alone", async () => {
    let t = 0;
    const h = createSwrHandler(fakeInner(() => t));
    await h.set("k", Promise.resolve({ value: bytes("x"), tags: [], stale: 0, timestamp: t, expire: 10, revalidate: 10 }));
    t += 11_000;
    expect(await h.get("k", [])).toBeUndefined();
  });
});
