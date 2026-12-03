import { describe, expect, it } from "vitest";
import { resetCounters, snapshot } from "@/lib/markets/metrics";
import type { Account } from "@/lib/types";
import bulkAccount from "./__fixtures__/bulk-account.json";
import bulletAccount from "./__fixtures__/bullet-account.json";
import jupPositions from "./__fixtures__/jupiter-perps-positions.json";
import pacAccount from "./__fixtures__/pacifica-account.json";
import pacPositions from "./__fixtures__/pacifica-positions.json";
import pacPrices from "./__fixtures__/pacifica-prices.json";
import { baseSymbol, parseBulk, parseBullet, parseJupiterPerps, parsePacifica, VenueService } from "./index";
import { parsePacificaEquity, parsePacificaMarks } from "./parse";

const W = "CHq7sweZ5nvSsbAi43CaSd55zdoWwbZ77QFiHvTtSnVv";
const AT = Date.UTC(2026, 11, 3, 16);

function mockFetch(routes: [RegExp, number, unknown][], calls: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    const hit = routes.find(([re]) => re.test(url));
    if (!hit) return new Response("not routed", { status: 500 });
    return new Response(JSON.stringify(hit[2]), { status: hit[1], headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

const emptyPhoenix = async (): Promise<Account> => ({ authority: W, slot: 0, fetchedAt: AT, positions: [], cross: null, totalEquity: 0, empty: true });

const ALL: [RegExp, number, unknown][] = [
  [/perps-api\.jup\.ag/, 200, jupPositions],
  [/pacifica\.fi.*positions/, 200, pacPositions],
  [/pacifica\.fi.*account/, 200, pacAccount],
  [/pacifica\.fi.*prices/, 200, pacPrices],
  [/bulk\.trade/, 200, bulkAccount],
  [/bullet\.xyz/, 200, bulletAccount],
];

describe("venue parsers (recorded payloads, Dec 3 2026)", () => {
  it("Jupiter Perps: USD size, isolated, real liq", () => {
    const { positions } = parseJupiterPerps(jupPositions, W);
    expect(positions).toHaveLength(2);
    const short = positions.find((p) => p.side === "short")!;
    expect(short).toMatchObject({ venue: "jupiter-perps", symbol: "SOL", marginMode: "isolated", entry: 64.72, mark: 67.79, liq: 68.73, leverage: 15.46 });
    expect(short.sizeUsd).toBeCloseTo(202797.08, 2);
    expect(short.size).toBeCloseTo(202797.08 / 67.79, 6);
    expect(new Set(positions.map((p) => p.id)).size).toBe(2);
  });

  it("Pacifica: ask = short, marks from /info/prices, cross leverage on account equity", () => {
    const marks = parsePacificaMarks(pacPrices);
    const equity = parsePacificaEquity(pacAccount)!;
    const ps = parsePacifica(pacPositions, "DbB3", marks, equity);
    expect(ps).toHaveLength(4);
    const btc = ps.find((p) => p.symbol === "BTC")!;
    expect(btc.side).toBe("short");
    expect(btc.marginMode).toBe("cross");
    expect(btc.mark).toBe(marks.get("BTC"));
    expect(btc.leverage).toBeCloseTo((0.39991 * btc.mark) / equity, 8);
    expect(btc.liq).toBeCloseTo(1343444.96, 1);
    // Negative liquidation price means none.
    const none = parsePacifica({ data: [{ ...pacPositions.data[0], liquidation_price: "-1" }] }, "x", marks, equity)[0];
    expect(none.liq).toBeNull();
    expect(none.liqNote).toMatch(/no liquidation/);
  });

  it("BULK: signed size, fairPrice as mark, 0 liq is none", () => {
    const { positions, equityUsd } = parseBulk(bulkAccount, "u");
    expect(equityUsd).toBe(5210.4);
    const sol = positions.find((p) => p.symbol === "SOL")!;
    expect(sol).toMatchObject({ side: "short", size: 120.5, entry: 135.8, mark: 136.42, liq: 171.9, leverage: 3.16, marginMode: "cross", venueSymbol: "SOL-USD" });
    const btc = positions.find((p) => p.symbol === "BTC")!;
    expect(btc.liq).toBeNull();
  });

  it("Bullet: leverage is effective, not the 1000x setting; 0 liq is flagged", () => {
    const { positions, equityUsd } = parseBullet(bulletAccount, "5kFy");
    expect(positions).toHaveLength(3);
    expect(equityUsd).toBeCloseTo(201.208, 3);
    const ray = positions.find((p) => p.symbol === "RAY")!;
    expect(ray.side).toBe("short");
    expect(ray.liq).toBeCloseTo(185.953, 3);
    expect(ray.leverage).toBeCloseTo(1.321 / 201.208, 6);
    const doge = positions.find((p) => p.symbol === "DOGE")!;
    expect(doge.liq).toBeNull();
    expect(doge.liqNote).toMatch(/not proof/);
    expect(positions.every((p) => p.leverage < 1)).toBe(true);
  });

  it("names markets the way Brace does", () => {
    expect(["SOL-USD", "sol-perp", "BTC", "ETH-USDC"].map(baseSymbol)).toEqual(["SOL", "SOL", "BTC", "ETH"]);
  });

  it("rejects payloads in an unexpected shape", () => {
    expect(() => parseJupiterPerps({ nope: 1 }, W)).toThrow(/dataList/);
    expect(() => parseBullet({}, W)).toThrow(/positions/);
    expect(() => parseBulk([{}], W)).toThrow(/fullAccount/);
  });
});

describe("portfolio across venues", () => {
  it("reads every venue in parallel, normalises and sorts by size", async () => {
    resetCounters();
    const calls: string[] = [];
    const svc = new VenueService({ fetchImpl: mockFetch(ALL, calls), now: () => AT, phoenix: emptyPhoenix });
    const p = await svc.portfolio(W);
    expect(p.venues.map((v) => v.venue)).toEqual(["phoenix", "jupiter-perps", "pacifica", "bulk", "bullet"]);
    expect(p.venues.find((v) => v.venue === "phoenix")!.empty).toBe(true);
    expect(p.positions).toHaveLength(2 + 4 + 2 + 3);
    expect(p.positions[0].sizeUsd).toBeGreaterThanOrEqual(p.positions[1].sizeUsd);
    expect(calls.filter((c) => c.startsWith("POST")).length).toBe(1);
    // A second read inside 15 s is served from cache: no upstream calls.
    const before = calls.length;
    await svc.portfolio(W);
    expect(calls.length).toBe(before);
    expect(snapshot()["perps-api.jup.ag"].hitRate).toBe(0.5);
  });

  it("a venue without an account is empty, a failing venue reports an error, neither breaks the rest", async () => {
    const svc = new VenueService({
      fetchImpl: mockFetch([[/bulk\.trade/, 404, { error: { code: "ACCOUNT_NOT_FOUND" } }], [/bullet\.xyz/, 503, {}], ...ALL]),
      now: () => AT,
      sleep: async () => {},
      phoenix: async () => {
        throw new Error("phoenix 429");
      },
    });
    const p = await svc.portfolio(W);
    const by = Object.fromEntries(p.venues.map((v) => [v.venue, v]));
    expect(by.bulk).toMatchObject({ empty: true, positions: [] });
    expect(by.bulk.error).toBeUndefined();
    expect(by.bullet.error).toMatch(/503/);
    expect(by.phoenix.error).toMatch(/429/);
    expect(p.positions).toHaveLength(6);
  });

  it("Phoenix positions map across with Phoenix's own liq", async () => {
    const acct: Account = {
      authority: W, slot: 1, fetchedAt: AT, empty: false, cross: null, totalEquity: 1000,
      positions: [{ id: `${W}:0:1:SOL`, symbol: "SOL", side: "long", size: 10, entryPrice: 100, markPrice: 101, notional: 1010, marginMode: "isolated", subaccountIndex: 1, collateral: 50, unrealizedPnl: 10, maintenanceRate: 0.01, otherMaintenanceMargin: 0, phoenixLiquidationPrice: null, leverage: 20.2 }],
    };
    const svc = new VenueService({ fetchImpl: mockFetch(ALL), now: () => AT, phoenix: async () => acct });
    const s = await svc.read("phoenix", W);
    expect(s.positions[0]).toMatchObject({ venue: "phoenix", sizeUsd: 1010, liq: null, leverage: 20.2, marginMode: "isolated" });
    expect(s.equityUsd).toBe(1000);
  });
});

describe("no-account answers are cached", () => {
  it("a 404 venue is not asked again for 60 s", async () => {
    const calls: string[] = [];
    let t = AT;
    const svc = new VenueService({ fetchImpl: mockFetch([[/bulk\.trade/, 404, { error: { code: "ACCOUNT_NOT_FOUND" } }]], calls), now: () => t });
    expect((await svc.read("bulk", W)).empty).toBe(true);
    expect((await svc.read("bulk", W)).empty).toBe(true);
    expect(calls).toHaveLength(1);
    t += 61_000;
    await svc.read("bulk", W);
    expect(calls).toHaveLength(2);
  });
});
