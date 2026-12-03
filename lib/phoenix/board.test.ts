import { describe, expect, it } from "vitest";
import markets from "./__fixtures__/markets.json";
import statsBody from "./__fixtures__/stats.json";
import { buildMarketBoard, eventRiskFor, nextEventFor } from "./board";
import { parseMarkets } from "./markets";
import { parseMarketStats, parseMarketStatsList, type RawMarketStats } from "./stats";

const M = parseMarkets(markets as never);
const S = parseMarketStatsList(statsBody as { markets: RawMarketStats[] });
const DEC3 = Date.UTC(2026, 11, 3, 15, 0);

describe("market stats", () => {
  it("converts Phoenix's percent funding to fractions and OI to USD", () => {
    const s = parseMarketStats({
      symbol: "SOL",
      timestamp_ms: "1796310052000",
      mark_price: 66.16,
      oracle_price: 66.21,
      prev_day_mark_price: 72.15,
      open_interest: 37092.56,
      day_volume_usd: 10661760.18,
      day_volume_base: 160097.94,
      current_funding_rate: 0.0010002267231,
      eight_hour_funding_rate: 0.00800181378476,
      annualized_funding_rate: 8.76198609432,
      market_cap: 38884923698.44,
    })!;
    expect(s.fundingRateHourly).toBeCloseTo(1.0002e-5, 9);
    expect(s.fundingRateAnnual).toBeCloseTo(0.0876, 4);
    expect(s.fundingRateHourly * 8760).toBeCloseTo(s.fundingRateAnnual, 4);
    expect(s.openInterestUsd).toBeCloseTo(37092.56 * 66.16, 2);
    expect(s.change24h).toBeCloseTo((66.16 - 72.15) / 72.15, 7);
    expect(s.at).toBe(1796310052000);
  });

  it("drops rows without a usable mark", () => {
    expect(parseMarketStats({ symbol: "X", timestamp_ms: 0, mark_price: 0 })).toBeNull();
    expect(S.size).toBe(17);
  });
});

describe("market board", () => {
  const rows = buildMarketBoard(M.values(), S, DEC3);
  const sol = rows.find((r) => r.symbol === "SOL")!;

  it("has every active market, most traded first, with live stats joined", () => {
    expect(rows.length).toBe([...M.values()].filter((m) => m.status === "active").length);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1]!.stats?.volume24hUsd ?? -1).toBeGreaterThanOrEqual(rows[i]!.stats?.volume24hUsd ?? -1);
    }
    expect(sol.stats?.markPrice).toBeGreaterThan(0);
    expect(rows.find((r) => r.symbol === "ETH")?.stats).toBeNull();
  });

  it("SOL through the jobs report reproduces the brief's 20x number and a 1% safe leverage", () => {
    expect(sol.maxLeverage).toBe(25);
    expect(sol.maintenanceRate).toBeCloseTo(0.02, 9);
    expect(sol.nextEvent?.id).toBe("jobs-2026-12-04");
    const at20 = sol.eventRisk!.odds.find((o) => o.leverage === 20)!;
    expect(at20.long).toBeCloseTo(0.0969, 3);
    expect(sol.eventRisk!.odds.map((o) => o.leverage)).toEqual([5, 10, 20, 25]);
    const longs = sol.eventRisk!.odds.map((o) => o.long);
    expect([...longs].sort((a, b) => a - b)).toEqual(longs);
    expect(sol.eventRisk!.safeLeverage.long).toBeCloseTo(14.54, 1);
  });

  it("works without stats (Phoenix stats call down)", () => {
    const bare = buildMarketBoard(M.values(), null, DEC3);
    expect(bare.length).toBe(rows.length);
    expect(bare.every((r) => r.stats === null && r.eventRisk)).toBe(true);
  });

  it("an equity's own earnings beat a later macro release as its next event", () => {
    // MU: the fixture's Phoenix metadata says Dec 23, Micron reports Dec 17 (lib/events/earnings-overrides.ts).
    const eq = [...M.values()].find((m) => m.earningsDates?.some((e) => e.date === "2026-12-23"))!;
    const ev = nextEventFor(eq, Date.UTC(2026, 11, 16));
    expect(ev?.kind).toBe("earnings");
    expect(ev?.symbol).toBe(eq.symbol);
    expect(ev?.id).toBe(`earnings-${eq.symbol.toLowerCase()}-2026-12-17`);
    // Earnings move only their own stock: a much larger jump than a macro print.
    expect(eventRiskFor(eq, ev!).jumpSd).toBeGreaterThan(eventRiskFor(eq, nextEventFor(eq, DEC3)!).jumpSd);
  });

  it("prices all markets fast", () => {
    const t = performance.now();
    buildMarketBoard(M.values(), S, DEC3 + 1);
    expect(performance.now() - t).toBeLessThan(50); // cached risk: join only
  });
});
