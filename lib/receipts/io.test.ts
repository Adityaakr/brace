import { describe, expect, it } from "vitest";

import { fetchJson, HttpError, mapLimit, newIoStats } from "./io";

const noSleep = async () => {};

describe("fetchJson", () => {
  it("retries network resets and 5xx, then succeeds", async () => {
    let n = 0;
    const fetchImpl = (async () => {
      n++;
      if (n === 1) throw new TypeError("fetch failed: ECONNRESET");
      if (n === 2) return new Response("busy", { status: 503 });
      return new Response('{"ok":true}');
    }) as unknown as typeof fetch;
    const stats = newIoStats();
    await expect(fetchJson("https://x.test/a", { fetchImpl, stats, sleep: noSleep })).resolves.toEqual({ ok: true });
    expect(stats).toMatchObject({ calls: 3, retries: 2, failures: 0 });
    expect(stats.byHost["x.test"]).toBe(3);
  });

  it("does not retry a 404 and reports HttpError", async () => {
    let n = 0;
    const fetchImpl = (async () => {
      n++;
      return new Response("nope", { status: 404 });
    }) as unknown as typeof fetch;
    const stats = newIoStats();
    await expect(fetchJson("https://x.test/b?token=secret", { fetchImpl, stats, sleep: noSleep })).rejects.toBeInstanceOf(HttpError);
    expect(n).toBe(1);
    expect(stats.failures).toBe(1);
  });

  it("redacts query strings in error messages", async () => {
    const fetchImpl = (async () => new Response("x", { status: 400 })) as unknown as typeof fetch;
    await expect(fetchJson("https://x.test/b?token=secret", { fetchImpl, sleep: noSleep })).rejects.toThrow(/x\.test\/b:/);
  });

  it("gives up after the retry budget", async () => {
    const fetchImpl = (async () => new Response("x", { status: 429 })) as unknown as typeof fetch;
    const stats = newIoStats();
    await expect(fetchJson("https://x.test/c", { fetchImpl, stats, retries: 2, sleep: noSleep })).rejects.toThrow(/429/);
    expect(stats.calls).toBe(3);
  });
});

describe("mapLimit", () => {
  it("bounds concurrency, keeps order and isolates failures", async () => {
    let inFlight = 0;
    let peak = 0;
    const res = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (x) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 2));
      inFlight--;
      if (x === 4) throw new Error("bad");
      return x * 10;
    });
    expect(peak).toBeLessThanOrEqual(3);
    expect(res.map((r) => (r.ok ? r.value : "err"))).toEqual([10, 20, 30, "err", 50, 60, 70]);
  });
});

describe("HostLimiter", () => {
  it("allows a burst, then paces to the rate, and honours pauses", async () => {
    let now = 0;
    const waits: number[] = [];
    const sleep = async (ms: number) => {
      waits.push(ms);
      now += ms;
    };
    const { HostLimiter } = await import("./io");
    const l = new HostLimiter(2, 3, sleep, () => now);
    for (let i = 0; i < 3; i++) await l.acquire();
    expect(waits).toEqual([]);
    await l.acquire();
    expect(now).toBe(500);
    l.pause(2000);
    await l.acquire();
    expect(now).toBe(2500);
  });

  it("serves a high-priority caller before normal ones waiting on the same host", async () => {
    const { HostLimiter } = await import("./io");
    let now = 0;
    // Time passes for a sleeper only once it is woken, so every caller below asks at t=0.
    const sleep = async (ms: number) => {
      await new Promise((r) => setTimeout(r, 0));
      now += ms;
    };
    const l = new HostLimiter(1, 1, sleep, () => now);
    await l.acquire(); // the burst is spent
    const order: string[] = [];
    // Three cache fills queue first; the visitor's read arrives last and still goes first.
    const normals = [1, 2, 3].map((i) => l.acquire().then(() => order.push(`n${i}`)));
    const high = l.acquire("high").then(() => order.push("high"));
    await Promise.all([...normals, high]);
    expect(order[0]).toBe("high");
    expect(order).toHaveLength(4);
  });

  it("pauses the host on 429 instead of sleeping per caller", async () => {
    const { HostLimiter } = await import("./io");
    let now = 0;
    const sleep = async (ms: number) => {
      now += ms;
    };
    const limiter = new HostLimiter(100, 100, sleep, () => now);
    let n = 0;
    const fetchImpl = (async () => {
      n++;
      return n === 1 ? new Response("slow down", { status: 429, headers: { "retry-after": "2" } }) : new Response("{}");
    }) as unknown as typeof fetch;
    await fetchJson("https://p.test/x", { fetchImpl, limiter, sleep });
    expect(now).toBeGreaterThanOrEqual(2000);
    expect(n).toBe(2);
  });
});
