import { describe, expect, it } from "vitest";
import { catalogEntry } from "./catalog";
import jupFed from "./__fixtures__/jup-fed.json";
import jupFedSearch from "./__fixtures__/jup-fed-search.json";
import { JupiterSource, parseHits, pickHit, toGammaEvent } from "./jupiter";
import { Crowd } from "./service";

/** Recorded 2026-12-07 ~23:45 UTC from api.jup.ag/prediction/v1 (rules trimmed). */
const AT = Date.UTC(2026, 11, 7, 23, 45);
const noSleep = async () => {};

function jupMock(fail = false) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (fail) return new Response("{}", { status: 503 });
    if (url.includes("/events/search?")) return Response.json(jupFedSearch);
    if (url.includes("/events/POLY-770450?")) return Response.json(jupFed);
    return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("jupiter odds", () => {
  it("picks the current dated question, not the multi-meeting ladders", () => {
    const hits = parseHits(jupFedSearch);
    const hit = pickHit(hits, catalogEntry("fed")!.jupiter!.title, AT);
    expect(hit?.eventId).toBe("POLY-770450");
    expect(hit?.title).toBe("Fed Decision in December?");
    // After December's meeting closes, January's is next.
    expect(pickHit(hits, catalogEntry("fed")!.jupiter!.title, Date.UTC(2026, 11, 10))?.title).toBe("Fed Decision in January?");
  });

  it("reads micro-USD prices into a mid, with the book's bid and ask", () => {
    const ev = toGammaEvent(jupFed);
    const hike = ev.markets.find((m) => m.groupItemTitle === "25 bps increase")!;
    expect(hike.bestAsk).toBeCloseTo(0.975, 6);
    expect(hike.bestBid).toBeCloseTo(0.973, 6);
    expect(hike.prices[0]).toBeCloseTo(0.974, 6);
    expect(hike.tokenIds[0]).toMatch(/^\d{20,}$/);
    expect(ev.volume).toBeGreaterThan(1_000_000);
  });

  it("serves the Fed as a Jupiter question, linked to Jupiter, labelled as Jupiter", async () => {
    const { fetchImpl } = jupMock();
    const src = new JupiterSource({ fetchImpl, now: () => AT, sleep: noSleep, apiKey: null });
    const [m] = await src.read(catalogEntry("fed")!);
    expect(m.source).toBe("jupiter");
    expect(m.id).toBe("jupiter:POLY-770450");
    expect(m.url).toBe("https://jup.ag/prediction/POLY-770450");
    expect(m.shape).toBe("categorical");
    expect(m.headline).toMatch(/^25 bps increase 9\d%$/);
    expect(m.outcomes.reduce((a, o) => a + o.prob, 0)).toBeCloseTo(1, 6);
  });

  it("orders buckets by their number, with ≤ and ≥ at the ends", () => {
    const raw = {
      eventId: "POLY-1",
      metadata: { title: "Core CPI YoY - November 2026", closeTime: "2026-12-10T13:30:00Z" },
      markets: ["2.9%", "≥3.2%", "2.8%", "≤2.3%"].map((t, i) => ({ marketId: `M${i}`, title: t, status: "open", pricing: { buyYesPriceUsd: 300000, sellYesPriceUsd: 200000 } })),
    };
    const ev = toGammaEvent(raw);
    const order = [...ev.markets].sort((a, b) => a.groupItemThreshold - b.groupItemThreshold).map((m) => m.groupItemTitle);
    expect(order).toEqual(["≤2.3%", "2.8%", "2.9%", "≥3.2%"]);
  });

  it("leads the board and drops the Polymarket copy of the same book", async () => {
    const { fetchImpl } = jupMock();
    const poly = { read: async () => [{ id: "polymarket:x", source: "polymarket" as const }] };
    const crowd = new Crowd({
      env: { KALSHI_PUBLIC_DISPLAY: "0", CROWD_SOURCES: "jupiter,polymarket" },
      fetchImpl,
      now: () => AT,
      sleep: noSleep,
      resolveEvent: () => null,
      readers: { polymarket: poly as never },
    });
    const fed = await crowd.forKey("fed", { source: "all" });
    expect(fed.map((m) => m.source)).toEqual(["jupiter"]);
    // Where Jupiter lists nothing (crypto ladders), Polymarket still answers.
    const sol = await crowd.forKey("sol-week", { source: "all" });
    expect(sol.map((m) => m.source)).toEqual(["polymarket"]);
  });

  it("caches: a warm read costs no call; a failing Jupiter falls back to the next source", async () => {
    const ok = jupMock();
    const src = new JupiterSource({ fetchImpl: ok.fetchImpl, now: () => AT, sleep: noSleep, apiKey: null });
    await src.read(catalogEntry("fed")!);
    const n = ok.calls.length;
    await src.read(catalogEntry("fed")!);
    expect(ok.calls.length).toBe(n);

    const down = jupMock(true);
    const poly = { read: async () => [{ id: "polymarket:x", source: "polymarket" as const }] };
    const crowd = new Crowd({ env: { CROWD_SOURCES: "jupiter,polymarket", KALSHI_PUBLIC_DISPLAY: "0" }, fetchImpl: down.fetchImpl, now: () => AT, sleep: noSleep, resolveEvent: () => null, readers: { polymarket: poly as never } });
    expect((await crowd.forKey("fed")).map((m) => m.source)).toEqual(["polymarket"]);
  });
});
