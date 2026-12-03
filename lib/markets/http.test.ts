import { beforeEach, describe, expect, it } from "vitest";
import { HttpClient, mapLimit, UpstreamError } from "./http";
import { counters, Meter, resetCounters } from "./metrics";

const ok = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

function client(responses: (() => Response | Promise<Response>)[], opts: Partial<ConstructorParameters<typeof HttpClient>[0]> = {}) {
  let i = 0;
  const calls: string[] = [];
  let t = 1_000_000;
  const http = new HttpClient({
    host: "test",
    fetchImpl: (async (url: string) => {
      calls.push(url);
      const r = responses[Math.min(i++, responses.length - 1)];
      return r();
    }) as typeof fetch,
    now: () => t,
    sleep: async () => {},
    ...opts,
  });
  return { http, calls, advance: (ms: number) => (t += ms) };
}

const parse = (raw: unknown) => raw as { v: number };

describe("HttpClient", () => {
  beforeEach(() => resetCounters());

  it("caches fresh values and counts hits", async () => {
    const { http, calls } = client([() => ok({ v: 1 })]);
    const m = new Meter();
    expect(await http.json({ url: "u", ttlMs: 1000, parse, meter: m })).toEqual({ v: 1 });
    expect(await http.json({ url: "u", ttlMs: 1000, parse, meter: m })).toEqual({ v: 1 });
    expect(calls).toHaveLength(1);
    expect(m.upstreamCalls).toBe(1);
    expect(m.cacheHits).toBe(1);
    expect(counters("test").cacheHits).toBe(1);
  });

  it("coalesces concurrent identical reads into one fetch", async () => {
    const { http, calls } = client([() => ok({ v: 2 })]);
    const r = await Promise.all(Array.from({ length: 10 }, () => http.json({ url: "u", ttlMs: 0, parse })));
    expect(r.every((x) => x.v === 2)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(counters("test").coalesced).toBe(9);
  });

  it("retries 5xx and 429 then succeeds", async () => {
    const { http, calls } = client([() => ok({}, 503), () => ok({}, 429, { "retry-after": "1" }), () => ok({ v: 3 })]);
    expect(await http.json({ url: "u", ttlMs: 0, parse })).toEqual({ v: 3 });
    expect(calls).toHaveLength(3);
    expect(counters("test").retries).toBe(2);
  });

  it("does not retry a 404", async () => {
    const { http, calls } = client([() => ok({}, 404)]);
    await expect(http.json({ url: "u", ttlMs: 0, parse })).rejects.toMatchObject({ status: 404, retryable: false });
    expect(calls).toHaveLength(1);
  });

  it("retries network errors and gives up after the budget", async () => {
    const { http, calls } = client([() => Promise.reject(new TypeError("fetch failed"))], { retries: 2 });
    await expect(http.json({ url: "u", ttlMs: 0, parse })).rejects.toBeInstanceOf(UpstreamError);
    expect(calls).toHaveLength(3);
  });

  it("serves a stale value when the upstream fails", async () => {
    const { http, advance } = client([() => ok({ v: 4 }), () => ok({}, 500)], { retries: 0 });
    await http.json({ url: "u", ttlMs: 1000, staleMs: 60_000, parse });
    advance(2000);
    expect(await http.json({ url: "u", ttlMs: 1000, staleMs: 60_000, parse })).toEqual({ v: 4 });
    expect(counters("test").staleServed).toBe(1);
  });

  it("opens the breaker after repeated failures and stops calling", async () => {
    const { http, calls, advance } = client([() => ok({}, 500)], { retries: 0, breakerThreshold: 3, breakerCooldownMs: 10_000 });
    for (let i = 0; i < 3; i++) await expect(http.json({ url: `u${i}`, ttlMs: 0, parse })).rejects.toThrow();
    expect(http.down).toBe(true);
    await expect(http.json({ url: "u9", ttlMs: 0, parse })).rejects.toThrow(/cooling down/);
    expect(calls).toHaveLength(3);
    advance(10_001);
    expect(http.down).toBe(false);
  });

  it("rejects a body in an unexpected shape without retrying", async () => {
    const { http, calls } = client([() => ok({ nope: 1 })]);
    const strict = (raw: unknown) => {
      if (!(raw as { v?: number }).v) throw new Error("no v");
      return raw;
    };
    await expect(http.json({ url: "u", ttlMs: 0, parse: strict })).rejects.toThrow(/unexpected body/);
    expect(calls).toHaveLength(1);
  });

  it("supports a per-value TTL", async () => {
    const { http, calls, advance } = client([() => ok({ v: 5 })]);
    const req = { url: "u", ttlMs: 10, ttlFor: () => 60_000, parse };
    await http.json(req);
    advance(30_000);
    await http.json(req);
    expect(calls).toHaveLength(1);
  });
});

describe("mapLimit", () => {
  it("keeps order and never exceeds the limit", async () => {
    let inflight = 0;
    let peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (x) => {
      inflight++;
      peak = Math.max(peak, inflight);
      await new Promise((r) => setTimeout(r, 1));
      inflight--;
      return x * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
    expect(peak).toBeLessThanOrEqual(3);
  });
});
