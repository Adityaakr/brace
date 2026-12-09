import { afterEach, describe, expect, it, vi } from "vitest";
import { authorized } from "@/lib/receipts/auth";
import { issueSession, passwordOk, sessionOk, statsApiAuthorized, statsSecrets } from "./auth";
import { count, flushCounters, instrument, pendingCounters, resetCountersForTests } from "./counters";
import { cleanPath, deviceOf, parseBeacon, refHost, visitorHash, type BeaconContext } from "./events";
import { parseRange } from "./query";

const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const ctx = (o: Partial<BeaconContext> = {}): BeaconContext => ({ userAgent: CHROME, country: "IN", selfHosts: new Set(["bracemarkets.com"]), now: 1_796_900_000_000, ...o });
const WALLET = "BtuwY2G2cE29JvjsuHZXzTXHpRbCKrqQZ9ojULrArCye";

describe("parseBeacon", () => {
  it("keeps allowed events, hashes the visitor and keeps no user agent or IP", () => {
    const rows = parseBeacon(
      {
        v: "abcdef0123456789",
        s: "sess0123456789",
        e: [
          { n: "pageview", p: "/trade/SOL?utm_source=x#top", r: "https://www.twitter.com/some/path", u: { source: "Twitter", medium: "social", campaign: "launch" } },
          { n: "wallet_connect", w: WALLET, x: { source: "click", kind: "Phantom", secret: "dropped", note: { nested: 1 } } },
          { n: "made_up_event" },
        ],
      },
      ctx(),
    );
    expect(Array.isArray(rows)).toBe(true);
    const r = rows as Exclude<typeof rows, string>;
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ name: "pageview", path: "/trade/SOL", ref: "twitter.com", utm_source: "twitter", utm_campaign: "launch", device: "desktop", country: "IN" });
    expect(r[0]!.visitor).toBe(visitorHash("v", "abcdef0123456789"));
    expect(r[0]!.visitor).not.toContain("abcdef");
    expect(JSON.parse(r[1]!.props!)).toEqual({ source: "click", kind: "Phantom" });
    expect(r[1]!.wallet).toBe(WALLET);
    expect(JSON.stringify(r)).not.toContain("Chrome");
  });

  it("always stores props as valid JSON, however long the values", () => {
    const long = "x".repeat(500);
    const rows = parseBeacon(
      { v: "abcdef0123456789", e: [{ n: "error", x: { sig: long, action: long, kind: long, market: long, code: long, play: long, stage: long, venue: long, source: long, route: long } }] },
      ctx(),
    ) as Exclude<ReturnType<typeof parseBeacon>, string>;
    const props = rows[0]!.props!;
    expect(props.length).toBeLessThanOrEqual(400);
    expect(Object.keys(JSON.parse(props)).length).toBeGreaterThan(0);
  });

  it("keeps only plain characters in prop values (no NUL, no lone surrogates)", () => {
    const rows = parseBeacon({ v: "abcdef0123456789", e: [{ n: "error", x: { code: "Type\u0000Error\ud83d", sig: "5abc😀def" } }] }, ctx()) as Exclude<ReturnType<typeof parseBeacon>, string>;
    expect(JSON.parse(rows[0]!.props!)).toEqual({ code: "TypeError", sig: "5abcdef" });
  });

  it("drops bots and automated clients entirely", () => {
    for (const ua of ["Googlebot/2.1", "curl/8.4", "HeadlessChrome/120", null]) {
      expect(parseBeacon({ v: "abcdef0123456789", e: [{ n: "pageview", p: "/" }] }, ctx({ userAgent: ua }))).toEqual([]);
    }
  });

  it("refuses a missing visitor id or event list, and caps a batch at 25", () => {
    expect(parseBeacon({ e: [] }, ctx())).toMatch(/visitor id/);
    expect(parseBeacon({ v: "short", e: [] }, ctx())).toMatch(/visitor id/);
    expect(parseBeacon({ v: "abcdef0123456789" }, ctx())).toMatch(/array/);
    const many = parseBeacon({ v: "abcdef0123456789", e: Array.from({ length: 80 }, () => ({ n: "pageview", p: "/" })) }, ctx());
    expect((many as unknown[]).length).toBe(25);
  });

  it("dates events from a wrong clock now, ignores a bad wallet and a bad country", () => {
    const rows = parseBeacon({ v: "abcdef0123456789", e: [{ n: "signin", t: 1, w: "not-a-wallet" }] }, ctx({ country: "zz-evil" })) as Exclude<ReturnType<typeof parseBeacon>, string>;
    expect(rows[0]!.at.getTime()).toBe(ctx().now);
    expect(rows[0]!.wallet).toBeNull();
    expect(rows[0]!.country).toBeNull();
  });

  it("classifies devices and cleans paths and referrers", () => {
    expect(deviceOf(IPHONE)).toBe("mobile");
    expect(deviceOf("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe("tablet");
    expect(deviceOf(CHROME)).toBe("desktop");
    expect(cleanPath("https://evil.com/x")).toBeNull();
    expect(cleanPath("//evil.com")).toBeNull();
    expect(cleanPath("/r/abc?x=1")).toBe("/r/abc");
    expect(refHost("https://bracemarkets.com/trade", new Set(["bracemarkets.com"]))).toBeNull();
    expect(refHost("not a url", new Set())).toBeNull();
  });
});

describe("stats auth", () => {
  const env = { BRACE_STATS_PASSWORD: "correct-horse-battery-staple", BRACE_SCHEDULER_SECRET: "scheduler-secret-0123456789", BRACE_ADMIN_TOKEN: "short" };

  it("takes the stats password or a long admin/cron secret, never a short one", () => {
    const secrets = statsSecrets(env);
    expect(secrets).toEqual(["correct-horse-battery-staple", "scheduler-secret-0123456789"]);
    expect(passwordOk("correct-horse-battery-staple", secrets)).toBe(true);
    expect(passwordOk("scheduler-secret-0123456789", secrets)).toBe(true);
    expect(passwordOk("short", secrets)).toBe(false);
    expect(passwordOk("", secrets)).toBe(false);
    expect(passwordOk(undefined, secrets)).toBe(false);
  });

  it("issues a session that verifies until it expires, and dies when the secrets change", () => {
    const secrets = statsSecrets(env);
    const now = 1_796_900_000_000;
    const s = issueSession(now, secrets)!;
    expect(sessionOk(s, now + 1_000, secrets)).toBe(true);
    expect(sessionOk(s, now + 8 * 86_400_000, secrets)).toBe(false);
    expect(sessionOk(s, now, ["another-password-0123456789"])).toBe(false);
    expect(sessionOk(`${Number(s.split(".")[0]) + 1}.${s.split(".")[1]}`, now, secrets)).toBe(false);
    expect(sessionOk(undefined, now, secrets)).toBe(false);
  });

  it("the JSON API takes the admin token or a cron secret as a bearer", () => {
    const e = { BRACE_ADMIN_TOKEN: "admin-token-0123456789abcdef", CRON_SECRET: "cron-secret-0123456789abcdef" };
    expect(statsApiAuthorized("Bearer admin-token-0123456789abcdef", e)).toBe(true);
    expect(statsApiAuthorized("Bearer cron-secret-0123456789abcdef", e)).toBe(true);
    expect(statsApiAuthorized("Bearer wrong", e)).toBe(false);
    expect(statsApiAuthorized(null, e)).toBe(false);
    expect(authorized("Bearer x", [], false)).toBe(false);
  });
});

describe("counters", () => {
  afterEach(() => resetCountersForTests(undefined, true));

  it("adds counts per day, name and key in memory", () => {
    resetCountersForTests(null);
    const now = Date.parse("2026-12-10T12:00:00Z");
    count("api", "v1/odds", 1, 12, now);
    count("api", "v1/odds", 1, 8, now);
    count("alerts", "fired", 3, 0, now);
    expect(pendingCounters()).toEqual([
      { day: "2026-12-10", name: "api", key: "v1/odds", n: 2, ms: 20 },
      { day: "2026-12-10", name: "alerts", key: "fired", n: 3, ms: 0 },
    ]);
  });

  it("instrument counts calls, latency and 4xx/5xx, re-throwing what the handler throws", async () => {
    resetCountersForTests(null);
    const ok = instrument("x/ok", async () => new Response("ok"));
    const bad = instrument("x/bad", async (req: Request) => Response.json({ url: req.url }, { status: 404 }));
    const boom = instrument("x/boom", async () => {
      throw new Error("boom");
    });
    await ok();
    await bad(new Request("http://x"));
    await expect(boom()).rejects.toThrow("boom");
    const keys = pendingCounters().map((c) => `${c.name}:${c.key}:${c.n}`);
    expect(keys).toEqual(expect.arrayContaining(["api:x/ok:1", "api:x/bad:1", "api_error:x/bad 404:1", "api:x/boom:1", "api_error:x/boom 500:1"]));
  });

  it("with no database a flush writes nothing and does not throw", async () => {
    resetCountersForTests(null);
    count("api", "a");
    await expect(flushCounters()).resolves.toBe(0);
  });

  it("puts counts back when the write fails, for the next flush", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = (() => {
      throw new Error("db down");
    }) as never;
    resetCountersForTests(failing);
    count("api", "a", 2);
    await flushCounters();
    expect(pendingCounters()).toMatchObject([{ key: "a", n: 2 }]);
    err.mockRestore();
  });
});

describe("parseRange", () => {
  const now = Date.parse("2026-12-10T15:00:00Z");
  it("defaults to the last 30 days, today included", () => expect(parseRange({}, now)).toEqual({ from: "2026-11-11", to: "2026-12-10" }));
  it("takes from/to, since/until, days and all", () => {
    expect(parseRange({ from: "2026-12-01", to: "2026-12-05" }, now)).toEqual({ from: "2026-12-01", to: "2026-12-05" });
    expect(parseRange({ since: "2026-12-08", until: "2026-12-09" }, now)).toEqual({ from: "2026-12-08", to: "2026-12-09" });
    expect(parseRange({ days: "7" }, now)).toEqual({ from: "2026-12-04", to: "2026-12-10" });
    expect(parseRange({ from: "all" }, now).from).toBe("2026-01-01");
  });
  it("ignores junk, swaps nothing silently past the end, and caps the span", () => {
    expect(parseRange({ from: "'; DROP", to: "x" }, now)).toEqual({ from: "2026-11-11", to: "2026-12-10" });
    expect(parseRange({ from: "2026-12-09", to: "2026-12-01" }, now)).toEqual({ from: "2026-12-01", to: "2026-12-01" });
    expect(parseRange({ from: "2020-01-01", to: "2026-12-10" }, now).from).toBe("2025-11-06");
  });
});
