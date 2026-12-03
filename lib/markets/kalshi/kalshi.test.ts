import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { mockFetch, type MockFetch } from "../__fixtures__/mock-fetch";
import { toEventOdds } from "../event-odds";
import { resetCounters } from "../metrics";
import { kalshiFee, kalshiOrderFee } from "./fees";
import { parseOrderbook, parseSingleEvent } from "./parse";
import { hawkishness, KalshiProvider } from "./provider";

const FED = { id: "fomc-2026-12-09", kind: "fomc" as const, releaseAt: Date.UTC(2026, 11, 9, 19, 0) };
const JOBS = { id: "jobs-2026-12-04", kind: "jobs" as const, releaseAt: Date.UTC(2026, 11, 4, 13, 30) };
const CPI = { id: "cpi-2026-12-10", kind: "cpi" as const, releaseAt: Date.UTC(2026, 11, 10, 13, 30) };
const NOW = Date.UTC(2026, 11, 3, 14, 0);

describe("kalshi fees", () => {
  it("matches the validation report: 500 contracts at 4c taker is $1.35", () => {
    expect(kalshiFee(500, 0.04)).toBe(1.35);
  });
  it("charges a quarter rate as maker and nothing at the bounds", () => {
    expect(kalshiFee(500, 0.04, { maker: true })).toBe(0.34);
    expect(kalshiFee(10, 0)).toBe(0);
    expect(kalshiFee(10, 1)).toBe(0);
  });
  it("sums per-fill fees, each rounded up to the cent", () => {
    expect(kalshiOrderFee([{ price: 0.05, size: 100 }, { price: 0.06, size: 100 }])).toBe(0.34 + 0.4);
  });
});

describe("kalshi parsers", () => {
  it("mirrors bids into asks: a NO bid at 95c is a YES offer at 5c", () => {
    const raw = JSON.parse(readFileSync(new URL("../__fixtures__/kalshi/ob-fed-h26.json", import.meta.url), "utf8"));
    const ob = parseOrderbook(raw, "KXFEDDECISION-26DEC-H26", NOW);
    const [bestNoBid, bestNoSize] = raw.orderbook_fp.no_dollars.at(-1);
    expect(ob.yesAsks[0]).toEqual({ price: Math.round((1 - Number(bestNoBid)) * 1e4) / 1e4, size: Number(bestNoSize) });
    expect(ob.yesAsks.map((l) => l.price)).toEqual([...ob.yesAsks.map((l) => l.price)].sort((a, b) => a - b));
    expect(ob.noAsks[0].price).toBeCloseTo(1 - 0.04, 6);
  });
  it("reads nested event markets and rounds 64.9999 strikes to 65", () => {
    const raw = JSON.parse(readFileSync(new URL("../__fixtures__/kalshi/sold-26dec0417.json", import.meta.url), "utf8"));
    const ev = parseSingleEvent(raw);
    expect(ev.markets.length).toBe(50);
    const s65 = ev.markets.find((m) => m.ticker.endsWith("T64.9999"));
    expect(s65?.strike).toEqual({ type: "greater", floor: 65, cap: null });
    expect(s65?.status).toBe("active");
  });
  it("orders Fed outcomes dovish to hawkish", () => {
    const t = ["X-H26", "X-C25", "X-H0", "X-C26", "X-H25"].sort((a, b) => hawkishness(a) - hawkishness(b));
    expect(t).toEqual(["X-C26", "X-C25", "X-H0", "X-H25", "X-H26"]);
  });
});

describe("KalshiProvider", () => {
  let mf: MockFetch;
  let k: KalshiProvider;
  beforeEach(() => {
    resetCounters();
    mf = mockFetch();
    k = new KalshiProvider({ fetchImpl: mf.fetch, now: () => NOW });
  });

  it("finds the Fed decision from the calendar in one call and prices the board", async () => {
    const ec = await k.eventContracts(FED);
    expect(mf.calls).toHaveLength(1);
    expect(mf.calls[0]).toContain("/events/KXFEDDECISION-26DEC");
    expect(ec?.shape).toBe("categorical");
    expect(ec?.contracts.map((c) => c.ticker.split("-").pop())).toEqual(["C26", "C25", "H0", "H25", "H26"]);
    const odds = toEventOdds(FED, ec!, NOW);
    expect(odds.headline).toMatch(/^Hike 25bps priced at 9\d%$/);
    expect(odds.outcomes.reduce((a, o) => a + o.prob, 0)).toBeCloseTo(1, 6);
  });

  it("maps the Dec 4 jobs report to the November payrolls ladder and finds its median", async () => {
    const ec = await k.eventContracts(JOBS);
    expect(ec?.eventTicker).toBe("KXPAYROLLS-26NOV");
    expect(ec?.shape).toBe("ladder");
    const odds = toEventOdds(JOBS, ec!, NOW);
    expect(odds.median).not.toBeNull();
    expect(odds.headline).toMatch(/^Market median .*k jobs$/);
    // P(above) is non-increasing in the strike.
    for (let i = 1; i < odds.outcomes.length; i++) expect(odds.outcomes[i].prob).toBeLessThanOrEqual(odds.outcomes[i - 1].prob);
  });

  it("maps CPI to the YoY ladder with a % median", async () => {
    const ec = await k.eventContracts(CPI);
    const odds = toEventOdds(CPI, ec!, NOW);
    expect(odds.median).toBeGreaterThan(3);
    expect(odds.median).toBeLessThan(4.5);
    expect(odds.headline).toMatch(/%$/);
  });

  it("serves repeat reads from cache and coalesces concurrent ones", async () => {
    await Promise.all([k.eventContracts(FED), k.eventContracts(FED), k.eventContracts(FED)]);
    await k.eventContracts(FED);
    expect(mf.calls).toHaveLength(1);
  });

  it("returns null for kinds Kalshi does not list", async () => {
    expect(await k.eventContracts({ id: "e", kind: "earnings", releaseAt: NOW })).toBeNull();
    expect(mf.calls).toHaveLength(0);
  });

  it("picks the first trading ladder after the release and implies a move", async () => {
    // 9am ET hourly (0409) is not trading in the fixtures → empty; 5pm ET daily is active.
    const ladder = await k.priceLadder("SOL", JOBS.releaseAt + 15 * 60_000);
    expect(mf.calls[0]).toContain("KXSOLD-26DEC0409");
    expect(ladder?.eventTicker).toBe("KXSOLD-26DEC0417");
    expect(ladder?.median).toBeGreaterThan(60);
    expect(ladder?.median).toBeLessThan(70);
    expect(ladder?.impliedLogSd).toBeGreaterThan(0);
    for (let i = 1; i < ladder!.points.length; i++) expect(ladder!.points[i].pAbove).toBeLessThanOrEqual(ladder!.points[i - 1].pAbove);
  });

  it("skips a listed hourly ladder that is not trading yet, and caches it until it opens", async () => {
    // 0410 is listed but "initialized" (opens 14:00Z); expect fallback to 5pm.
    const after = Date.UTC(2026, 11, 4, 14, 30);
    const ladder = await k.priceLadder("SOL", after);
    expect(ladder?.eventTicker).toBe("KXSOLD-26DEC0417");
    const callsBefore = mf.calls.length;
    await k.priceLadder("SOL", after);
    expect(mf.calls.length).toBe(callsBefore);
  });

  it("lists monthly touch contracts", async () => {
    const touch = await k.touchContracts("SOL", JOBS.releaseAt);
    expect(touch.length).toBeGreaterThan(0);
    expect(touch.every((c) => c.strike.type === "less" && c.strike.cap !== null)).toBe(true);
  });

  it("falls back to the series listing when the guessed ticker is missing", async () => {
    mf.override(/\/events\/KXFEDDECISION-26DEC\b/, 404, "{}");
    const fed = JSON.parse(readFileSync(new URL("../__fixtures__/kalshi/fed-26dec.json", import.meta.url), "utf8"));
    mf.override(/\/markets\?series_ticker=KXFEDDECISION/, 200, JSON.stringify({ markets: fed.event.markets, cursor: "" }));
    const ec = await k.eventContracts(FED);
    expect(ec?.eventTicker).toBe("KXFEDDECISION-26DEC");
    expect(mf.calls).toHaveLength(2);
  });
});
