import { describe, expect, it } from "vitest";
import { catalogEntry } from "./catalog";
import { crowdSources, crowdTtlMs, kalshiPublicDisplay } from "./config";
import { crowdMock, loadFixture, RECORDED_AT } from "./__fixtures__/mock";
import { gameMarkets, hlTime, parseFields, parseMeta, parseMids, policyRateMarket, touchMarket } from "./hyperliquid";
import { currentEvent, parseGammaEvent, parseTouchLabel, rulesSummary, toCrowdMarket } from "./polymarket";
import { Crowd } from "./service";
import { medianBucket } from "./shape";
import type { CrowdMarket } from "./types";

const entry = (k: string) => catalogEntry(k)!;
const event = (f: string) => parseGammaEvent(JSON.parse(loadFixture(f))[0]);
const sum = (m: CrowdMarket) => m.outcomes.reduce((a, o) => a + o.prob, 0);
const noSleep = async () => {};

describe("config", () => {
  it("KALSHI_PUBLIC_DISPLAY is off by default (Kalshi's terms) and only an explicit yes turns it on", () => {
    expect(kalshiPublicDisplay({})).toBe(false);
    for (const v of ["1", "true", "ON", "yes"]) expect(kalshiPublicDisplay({ KALSHI_PUBLIC_DISPLAY: v })).toBe(true);
    for (const v of ["0", "false", "OFF", "no", "", "maybe"]) expect(kalshiPublicDisplay({ KALSHI_PUBLIC_DISPLAY: v })).toBe(false);
    expect(crowdSources({})).toEqual(["jupiter", "polymarket", "hyperliquid"]);
    expect(crowdSources({ KALSHI_PUBLIC_DISPLAY: "1" })).toEqual(["jupiter", "polymarket", "hyperliquid", "kalshi"]);
    expect(crowdSources({ CROWD_SOURCES: "kalshi,polymarket" })).toEqual(["polymarket"]);
    // Even an explicit CROWD_SOURCES cannot bring Kalshi back while display is off.
    expect(crowdSources({ KALSHI_PUBLIC_DISPLAY: "0", CROWD_SOURCES: "kalshi,polymarket" })).toEqual(["polymarket"]);
    expect(crowdSources({ CROWD_SOURCES: "hyperliquid, bogus ,polymarket" })).toEqual(["hyperliquid", "polymarket"]);
  });

  it("cache TTL defaults to 60 s and is clamped", () => {
    expect(crowdTtlMs({})).toBe(60_000);
    expect(crowdTtlMs({ CROWD_TTL_SECONDS: "1" })).toBe(5_000);
    expect(crowdTtlMs({ CROWD_TTL_SECONDS: "99999" })).toBe(600_000);
  });
});

describe("Polymarket parsing (recorded 2026-12-03)", () => {
  it("Fed: five exclusive outcomes, renormalised, 25 bp hike on top", () => {
    const m = toCrowdMarket(entry("fed"), event("pm-fed.json"), RECORDED_AT);
    expect(m.shape).toBe("categorical");
    expect(m.outcomes.map((o) => o.label)).toEqual(["50+ bps decrease", "25 bps decrease", "No change", "25 bps increase", "50+ bps increase"]);
    expect(sum(m)).toBeCloseTo(1, 9);
    expect(m.headline).toBe("25 bps increase 95%");
    expect(m.url).toBe("https://polymarket.com/event/fed-decision-in-december-20260729232808632");
    expect(m.volumeUsd).toBeGreaterThan(90e6);
    expect(m.calendarKind).toBe("fomc");
    expect(m.asOf).toBe(RECORDED_AT);
  });

  it("BoE is the open question: hike 77%, hold 23%", () => {
    const m = toCrowdMarket(entry("boe"), event("pm-boe.json"), RECORDED_AT);
    const p = Object.fromEntries(m.outcomes.map((o) => [o.label, o.prob]));
    expect(p["25 bps increase"]).toBeCloseTo(0.77, 1);
    expect(p["No change"]).toBeCloseTo(0.22, 1);
  });

  it("CPI buckets keep ascending order and name the most likely and median bucket", () => {
    const m = toCrowdMarket(entry("cpi"), event("pm-cpi.json"), RECORDED_AT);
    expect(m.shape).toBe("buckets");
    expect(m.outcomes[0].label).toBe("≤3.3%");
    expect(m.outcomes.at(-1)!.label).toBe("≥4.4%");
    expect(m.headline).toBe("Most likely 3.7% (44%)");
    expect(medianBucket(m.outcomes)).toBe("3.7%");
  });

  it("jobs buckets: most likely differs from the median, both shown", () => {
    const m = toCrowdMarket(entry("payrolls"), event("pm-jobs.json"), RECORDED_AT);
    expect(m.headline).toMatch(/^Most likely 150k\+ \(\d+%\), median 100k to 125k$/);
  });

  it("SOL weekly touch ladder: strikes parsed, downside first, nearest strikes in the headline", () => {
    expect(parseTouchLabel("↓ 60")).toEqual({ strike: 60, direction: "down" });
    expect(parseTouchLabel("↑ 82,500")).toEqual({ strike: 82500, direction: "up" });
    expect(parseTouchLabel("No strike")).toBeNull();
    const m = toCrowdMarket(entry("sol-week"), event("pm-sol-week.json"), RECORDED_AT);
    expect(m.shape).toBe("touch");
    expect(m.underlying).toBe("SOL");
    const downs = m.outcomes.filter((o) => o.direction === "down").map((o) => o.strike);
    expect(downs).toEqual([...downs].sort((a, b) => b! - a!));
    expect(m.outcomes.findIndex((o) => o.direction === "up")).toBe(downs.length);
    const sixty = m.outcomes.find((o) => o.strike === 60 && o.direction === "down")!;
    expect(sixty.prob).toBeCloseTo(0.3275, 3);
    expect(m.headline).toBe("↓ $60 33% · ↑ $80 7%");
  });

  it("series with a year-long ladder sharing the end date: picks the most recent period", () => {
    const events = (JSON.parse(loadFixture("pm-eth-month-series.json")) as unknown[]).map(parseGammaEvent);
    expect(events.length).toBeGreaterThan(1);
    expect(currentEvent(events, RECORDED_AT)!.slug).toBe("what-price-will-ethereum-hit-in-december-2026");
    expect(currentEvent(events, Date.UTC(2030, 0, 1))).toBeNull();
  });

  it("single-market events are binary; shutdown deadlines are independent", () => {
    const avgo = toCrowdMarket(entry("avgo-eps"), event("pm-avgo.json"), RECORDED_AT);
    expect(avgo.shape).toBe("binary");
    expect(avgo.outcomes.map((o) => o.label)).toEqual(["Yes", "No"]);
    expect(sum(avgo)).toBeCloseTo(1, 9);
    const shut = toCrowdMarket(entry("shutdown"), event("pm-shutdown.json"), RECORDED_AT);
    expect(shut.shape).toBe("binary");
    expect(shut.headline).toBe("By December 12: 20%");
    expect(sum(shut)).toBeGreaterThan(0.5);
  });
});

describe("Polymarket depth and rules", () => {
  it("keeps 24 h volume, liquidity, the first paragraph of the rules and an http resolution source", () => {
    const raw = JSON.parse(loadFixture("pm-fed.json"))[0];
    const ev = parseGammaEvent({
      ...raw,
      volume24hr: 10714566.1,
      liquidity: "3897884.01",
      description: "This market resolves to the upper bound.\n\nSecond paragraph that should not ship.",
      resolutionSource: "",
      markets: raw.markets.map((m: Record<string, unknown>) => ({ ...m, resolutionSource: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm" })),
    });
    const m = toCrowdMarket(entry("fed"), ev, RECORDED_AT);
    expect(m.volume24hUsd).toBeCloseTo(10714566.1);
    expect(m.liquidityUsd).toBeCloseTo(3897884.01);
    expect(m.rules).toBe("This market resolves to the upper bound.");
    expect(m.resolutionSource).toBe("https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm");
  });

  it("absent fields stay absent (recorded fixtures carry none)", () => {
    const m = toCrowdMarket(entry("fed"), event("pm-fed.json"), RECORDED_AT);
    expect(m.volume24hUsd).toBeUndefined();
    expect(m.rules).toBeUndefined();
    expect(m.resolutionSource).toBeUndefined();
  });

  it("rulesSummary cuts long text at a sentence end", () => {
    const long = `${"The market resolves Yes if the Fed raises rates. ".repeat(10)}`;
    const r = rulesSummary(long, 120)!;
    expect(r.length).toBeLessThanOrEqual(120);
    expect(r.endsWith(".")).toBe(true);
    expect(rulesSummary("   ")).toBeUndefined();
  });
});

describe("Hyperliquid parsing (recorded 2026-12-03)", () => {
  const meta = parseMeta(JSON.parse(loadFixture("hl-outcomeMeta.json")));
  const mids = parseMids(JSON.parse(loadFixture("hl-allMids.json")));

  it("parses key:value descriptions and HL timestamps", () => {
    expect(parseFields("a:1|institution:Federal Open Market Committee|t:20261209-1900")).toEqual({ a: "1", institution: "Federal Open Market Committee", t: "20261209-1900" });
    expect(hlTime("20261209-1900")).toBe(Date.UTC(2026, 11, 9, 19, 0));
    expect(hlTime("bad")).toBeNull();
  });

  it("December FOMC: Hike priced near 98%", () => {
    const m = policyRateMarket(entry("fed"), meta, mids, RECORDED_AT)!;
    expect(m.source).toBe("hyperliquid");
    expect(m.title).toBe("Fed decision (December 2026)");
    expect(m.closesAt).toBe(Date.UTC(2026, 11, 9, 19));
    expect(m.headline).toMatch(/^Hike (9[5-9])%$/);
    expect(sum(m)).toBeCloseTo(1, 9);
    // After the decision time the question is no longer offered.
    expect(policyRateMarket(entry("fed"), meta, mids, Date.UTC(2026, 11, 10))).toBeNull();
  });

  it("BTC touch ladder: direction from spot, soonest expiry", () => {
    const m = touchMarket(entry("btc-month"), meta, mids, RECORDED_AT)!;
    expect(m.shape).toBe("touch");
    const spot = mids.get("BTC")!;
    for (const o of m.outcomes) expect(o.direction).toBe(o.strike! >= spot ? "up" : "down");
    expect(m.closesAt).toBe(Date.UTC(2027, 0, 1));
  });

  it("NFL: one matchup per upcoming game, sides renormalised", () => {
    const games = gameMarkets(entry("nfl"), meta, mids, RECORDED_AT);
    expect(games.length).toBeGreaterThan(0);
    for (const g of games) {
      expect(g.shape).toBe("matchup");
      expect(g.outcomes).toHaveLength(2);
      expect(sum(g)).toBeCloseTo(1, 9);
    }
    expect(games.map((g) => g.closesAt)).toEqual([...games.map((g) => g.closesAt)].sort((a, b) => a! - b!));
  });
});

describe("Crowd service", () => {
  const make = (env: Record<string, string> = {}, mock = crowdMock(), now = () => RECORDED_AT) => ({
    mock,
    crowd: new Crowd({ env, fetchImpl: mock.fetch, now, sleep: noSleep, resolveEvent: () => null }),
  });

  it("board: every topic answered, both venues for the Fed, labelled and timestamped", async () => {
    const { crowd } = make({ KALSHI_PUBLIC_DISPLAY: "0" });
    const b = await crowd.board();
    const fed = b.sections.find((s) => s.topic === "fed")!.markets;
    expect(fed.map((m) => m.source)).toEqual(["polymarket", "hyperliquid"]);
    for (const s of b.sections) for (const m of s.markets) {
      expect(m.asOf).toBe(RECORDED_AT);
      expect(m.url).toMatch(/^https:\/\//);
    }
    expect(b.sources.map((s) => s.source)).not.toContain("kalshi");
    // No fixture for these series: reported, not thrown.
    expect(b.missing).toEqual(expect.arrayContaining(["boc", "snb", "ecb", "boj"]));
  });

  it("KALSHI_PUBLIC_DISPLAY=0 never calls Kalshi", async () => {
    let kalshiReads = 0;
    const mock = crowdMock();
    const crowd = new Crowd({
      env: { KALSHI_PUBLIC_DISPLAY: "0" },
      fetchImpl: mock.fetch,
      now: () => RECORDED_AT,
      sleep: noSleep,
      readers: { kalshi: { read: async () => (kalshiReads++, []) } },
    });
    await crowd.board();
    await crowd.forKey("payrolls");
    expect(kalshiReads).toBe(0);
    expect(mock.calls.some((u) => u.includes("kalshi"))).toBe(false);
  });

  it("source selection: a single source, best-first fallback, and an unknown key", async () => {
    const { crowd } = make({ KALSHI_PUBLIC_DISPLAY: "0" });
    expect((await crowd.forKey("fed", { source: "hyperliquid" }))[0].source).toBe("hyperliquid");
    expect((await crowd.forKey("fed"))[0].source).toBe("polymarket");
    expect(await crowd.forKey("fed", { source: "kalshi" })).toEqual([]);
    expect(await crowd.forKey("nope")).toEqual([]);
  });

  it("forEvent joins on calendar kind and release time", async () => {
    const { crowd } = make({ KALSHI_PUBLIC_DISPLAY: "0" });
    const fed = await crowd.forEvent({ kind: "fomc", releaseAt: Date.UTC(2026, 11, 9, 19) }, { source: "all" });
    expect(fed.map((m) => m.source).sort()).toEqual(["hyperliquid", "polymarket"]);
    expect(await crowd.forEvent({ kind: "fomc", releaseAt: Date.UTC(2027, 2, 17, 18) })).toEqual([]);
    const cpi = await crowd.forEvent({ kind: "cpi", releaseAt: Date.UTC(2026, 11, 10, 13, 30) });
    expect(cpi.map((m) => m.key)).toContain("cpi");
  });

  it("touchLadders lists the crowd's ladders for an asset", async () => {
    const { crowd } = make({ KALSHI_PUBLIC_DISPLAY: "0" });
    const sol = await crowd.touchLadders("sol");
    expect(sol.map((m) => m.key)).toContain("sol-week");
    expect(sol.every((m) => m.shape === "touch" && m.underlying === "SOL")).toBe(true);
  });

  it("60 s cache: a warm board costs zero upstream calls; past TTL a failing source serves stale, flagged", async () => {
    let t = RECORDED_AT;
    const mock = crowdMock();
    // Polymarket's own cache path (Jupiter has its own test with its fixtures).
    const { crowd } = make({ KALSHI_PUBLIC_DISPLAY: "0", CROWD_SOURCES: "polymarket,hyperliquid" }, mock, () => t);
    const cold = await crowd.board();
    expect(cold.cost.upstreamCalls).toBeGreaterThan(5);
    const warm = await crowd.board();
    expect(warm.cost.upstreamCalls).toBe(0);
    expect(warm.cost.cacheHits).toBeGreaterThan(0);
    t += 61_000;
    mock.fail(/polymarket\.com/, 503);
    const later = await crowd.board();
    const fed = later.sections.find((s) => s.topic === "fed")!.markets.find((m) => m.source === "polymarket")!;
    expect(fed.stale).toBe(true);
    expect(fed.asOf).toBe(RECORDED_AT);
  });
});
