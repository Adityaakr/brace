import { describe, expect, it } from "vitest";
import evSol60 from "./__fixtures__/market/ev-sol60.json";
import book from "./__fixtures__/market/orderbook.json";
import market from "./__fixtures__/market/market.json";
import past from "./__fixtures__/market/past.json";
import pct from "./__fixtures__/market/pct.json";
import trades from "./__fixtures__/market/trades.json";
import { FED_EVENT, ORDER, worldMock } from "./__fixtures__/world";
import { WorldClient, WorldError } from "./client";
import { worldConfig } from "./config";
import { braceEventFor, servedEvent, worldDepth, worldMarketView } from "./view";

const T = "WXSOL60M-26DEC081300-60";
// 13:20 UTC, twenty minutes into the recorded round.
const NOW = Date.UTC(2026, 11, 8, 13, 20);

const client = (routes: [RegExp, number, unknown][]) => {
  const m = worldMock(routes);
  return { m, c: new WorldClient({ config: worldConfig({ WORLD_API_KEY: "test-key" }), fetchImpl: m.fetch, sleep: async () => {} }) };
};

const roundRoutes = (): [RegExp, number, unknown][] => [
  [/\/api\/v1\/market\/WXSOL60M-26DEC081300-60\/orderbook$/, 200, book],
  [/\/api\/v1\/market\/WXSOL60M-26DEC081300-60\/percentage-history\?/, 200, pct],
  [/\/api\/v1\/market\/WXSOL60M-26DEC081300-60$/, 200, market],
  [/\/api\/v1\/trades\/by-market\/WXSOL60M-26DEC081300-60\?/, 200, trades],
  [/\/api\/v1\/event\/WXSOL60M-26DEC081300\?/, 200, evSol60.events[0]],
  [/\/api\/v1\/events\?.*status=finalized/, 200, past],
];

describe("which World markets the view serves", () => {
  it("serves Up/Down rounds on the five assets and the Fed's brackets, nothing else", () => {
    expect(servedEvent(T)).toEqual({ kind: "round", asset: "SOL", windowMin: 60, eventTicker: "WXSOL60M-26DEC081300" });
    expect(servedEvent("WXFEDTARGET-26DEC-I25")).toEqual({ kind: "event", eventTicker: "WXFEDTARGET-26DEC" });
    expect(servedEvent("WXDOGE15M-26DEC081300-15")).toBeNull();
    expect(servedEvent("WXSOL15M-26DEC081300-60")).toBeNull();
    expect(servedEvent("WXELECTION-26NOV-DEM")).toBeNull();
    expect(servedEvent("../../etc")).toBeNull();
    expect(braceEventFor("WXFEDTARGET-26DEC")).toBe("fed-2026-12-09");
    expect(braceEventFor("WXFEDTARGET-27JAN")).toBeNull();
  });
});

describe("worldMarketView", () => {
  it("assembles a round: rules, book, fills, history and past rounds, from World's own reads", async () => {
    const { c } = client(roundRoutes());
    const v = await worldMarketView(T, c, { now: NOW, spot: false });
    expect(v).toMatchObject({ kind: "round", asset: "SOL", windowMin: 60, yesLabel: "Up", noLabel: "Down", title: "SOL Up or Down · 1 hour", braceEventId: null });
    expect(v.priceToBeat).toBeCloseTo(59.890395324, 6);
    expect(v.rules[0]).toMatch(/^If the Chainlink SOL\/USD 60-second time-weighted average price at Dec 8, 2026, 14:00 UTC/);
    expect(v.settlement).toEqual({ name: "Chainlink", url: "https://data.chain.link/streams/sol-usd-twap-60s-streams" });
    expect(v.book.yes?.askQty).toBeCloseTo(16.112293, 6);
    expect(v.trades).toHaveLength(7);
    expect(v.history.length).toBeGreaterThan(10);
    expect(v.past.map((p) => p.result)).toEqual(["down", "up", "down", "up"]);
    expect(v.past[0].ticker).toBe("WXSOL60M-26DEC081200-60");
    // Phoenix was left out on purpose: named, not silently empty.
    expect(v.missing).toEqual([]);
    expect(v.spot).toEqual([]);
  });

  it("names every read that failed and still renders the market", async () => {
    const { c } = client([[/\/api\/v1\/market\/WXSOL60M-26DEC081300-60$/, 200, market]]);
    const v = await worldMarketView(T, c, { now: NOW, spot: false });
    expect(v.ticker).toBe(T);
    expect(new Set(v.missing)).toEqual(new Set(["book", "trades", "history", "event", "past"]));
    expect(v.settlement).toBeNull();
  });

  it("refuses a market Brace does not offer before asking World", async () => {
    const { c, m } = client(roundRoutes());
    await expect(worldMarketView("WXDOGE15M-26DEC081300-15", c, { now: NOW })).rejects.toMatchObject({ code: "not-found", status: 404 });
    expect(m.calls).toHaveLength(0);
  });

  it("is off, not empty, without a key", async () => {
    const c = new WorldClient({ config: worldConfig({}), fetchImpl: worldMock().fetch, sleep: async () => {} });
    await expect(worldMarketView(T, c, { now: NOW })).rejects.toBeInstanceOf(WorldError);
  });

  it("assembles a Fed bracket with its siblings and links it to Brace's calendar event", async () => {
    const fed = FED_EVENT.markets[0];
    const { c } = client([
      [new RegExp(`/api/v1/market/${fed.ticker}$`), 200, fed],
      [/\/orderbook$/, 200, book],
      [/\/api\/v1\/event\/WXFEDTARGET-26DEC\?/, 200, FED_EVENT],
      [/\/trades\/by-market\//, 200, { trades: [] }],
      [/\/percentage-history\?/, 200, { points: [] }],
    ]);
    const v = await worldMarketView(fed.ticker, c, { now: Date.UTC(2026, 11, 7, 12) });
    expect(v).toMatchObject({ kind: "event", yesLabel: "Yes", noLabel: "No", asset: null, priceToBeat: null, braceEventId: "fed-2026-12-09" });
    expect(v.siblings.length).toBe(FED_EVENT.markets.length);
    expect(v.siblings.some((s) => s.ticker === fed.ticker)).toBe(true);
  });
});

describe("worldDepth", () => {
  it("prices five spends on the Order API and returns them as levels, refusals listed", async () => {
    let n = 0;
    const { c, m } = client([
      [/\/api\/v1\/market\/WXSOL60M-26DEC081300-60$/, 200, market],
      [/\/orderbook$/, 200, book],
    ]);
    // Contracts out grow slower than the spend: each rung costs more than the last; $2,000 has no route.
    m.route(/quote-api\.world\.xyz\/order\?/, 200, ORDER(5, 9));
    const sizes: Record<string, [number, number] | null> = { "5000000": [5, 9], "25000000": [25, 44], "100000000": [100, 170], "500000000": [500, 780], "2000000000": null };
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const amt = /[?&]amount=(\d+)/.exec(url)?.[1];
      if (amt && url.includes("/order?")) {
        n++;
        const s = sizes[amt];
        return s ? new Response(JSON.stringify(ORDER(s[0], s[1]))) : new Response(JSON.stringify({ code: "route_not_found", msg: "no route" }), { status: 400 });
      }
      return m.fetch(input, init);
    };
    const c2 = new WorldClient({ config: c.config, fetchImpl, sleep: async () => {} });
    const d = await worldDepth(T, "yes", c2, NOW);
    expect(n).toBe(5);
    expect(d.levels.map((l) => l.cumUsd)).toEqual([5, 25, 100, 500]);
    expect(d.levels.every((l, i) => i === 0 || l.price > d.levels[i - 1].price)).toBe(true);
    expect(d.refused).toEqual([2000]);
    expect(d.top?.ask).toBeCloseTo(0.62083504, 6);
    // Cached for five seconds: a second viewer costs no quotes.
    await worldDepth(T, "yes", c2, NOW + 1000);
    expect(n).toBe(5);
  });
});
