import { describe, expect, it } from "vitest";
import { memo, memoByKey } from "./cache";

function clock(start = 0) {
  let t = start;
  return { now: () => t, tick: (ms: number) => (t += ms) };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("memo stale-while-revalidate", () => {
  it("serves the stale value at once past the TTL and refreshes once behind it", async () => {
    const c = clock();
    let calls = 0;
    let next = deferred<number>();
    const m = memo(() => (calls++, next.promise), 1000, c.now, { swrMs: 5000 });
    const first = m.get();
    next.resolve(1);
    expect(await first).toBe(1);
    c.tick(1500);
    next = deferred<number>();
    // Past the TTL, inside the window: the old value, without waiting on the reload.
    expect(await m.get()).toBe(1);
    expect(await m.get()).toBe(1);
    expect(calls).toBe(2);
    next.resolve(2);
    await next.promise;
    await Promise.resolve();
    expect(await m.get()).toBe(2);
  });

  it("waits for the upstream once the value is older than TTL + window", async () => {
    const c = clock();
    let n = 0;
    const m = memo(async () => ++n, 1000, c.now, { swrMs: 1000 });
    expect(await m.get()).toBe(1);
    c.tick(2500);
    expect(await m.get()).toBe(2);
  });

  it("keeps the old value when the background refresh fails", async () => {
    const c = clock();
    let fail = false;
    const m = memo(async () => {
      if (fail) throw new Error("down");
      return 7;
    }, 1000, c.now, { swrMs: 10_000 });
    expect(await m.get()).toBe(7);
    fail = true;
    c.tick(2000);
    expect(await m.get()).toBe(7);
    await new Promise((r) => setTimeout(r, 0));
    expect(await m.get()).toBe(7);
  });

  it("without a window, behaves as before: a stale value waits for the reload", async () => {
    const c = clock();
    let n = 0;
    const m = memo(async () => ++n, 1000, c.now);
    expect(await m.get()).toBe(1);
    c.tick(1001);
    expect(await m.get()).toBe(2);
  });
});

describe("memoByKey stale-while-revalidate", () => {
  it("serves each key's stale value while one reload per key runs", async () => {
    const c = clock();
    const calls: string[] = [];
    let gate = deferred<void>();
    const m = memoByKey(
      async (k) => {
        calls.push(k);
        await gate.promise;
        return `${k}:${calls.length}`;
      },
      1000,
      10,
      c.now,
      { swrMs: 5000 },
    );
    const a = m.get("a");
    gate.resolve();
    expect(await a).toBe("a:1");
    c.tick(1200);
    gate = deferred<void>();
    expect(await m.get("a")).toBe("a:1");
    expect(await m.get("a")).toBe("a:1");
    expect(calls).toEqual(["a", "a"]);
    gate.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(await m.get("a")).toBe("a:2");
  });
});
