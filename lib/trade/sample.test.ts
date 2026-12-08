import { describe, expect, it } from "vitest";
import type { EventDef } from "@/lib/types";
import { contextOf } from "./seed";
import { timeoutTicket } from "./plays";
import { isSampleSeed, parseSample, SAMPLE_AUTHORITY, SAMPLE_DEFAULT, samplePosition, sampleSeed } from "./sample";

const market = { tiers: [{ maxLeverage: 20, maxSizeBase: 1e12, initialMarginRate: 0.05 }], maintenanceFactor: 0.5, takerFee: 0.00035 } as never;
const event: EventDef = {
  id: "fed-2026-12-09",
  kind: "fomc",
  title: "Fed decision",
  short: "Fed",
  releaseAt: Date.UTC(2026, 11, 9, 19),
  sourceZone: "America/New_York",
  source: { name: "Fed", url: "https://www.federalreserve.gov" },
  moves: ["crypto"],
};

describe("parseSample", () => {
  it("falls back to SOL long 20x with $1,000 field by field", () => {
    expect(parseSample({})).toEqual(SAMPLE_DEFAULT);
    expect(parseSample({ sym: "btc", side: "short" })).toEqual({ ...SAMPLE_DEFAULT, symbol: "BTC", side: "short" });
    expect(parseSample({ sym: "../etc", side: "sideways", lev: "abc", margin: "-5" })).toEqual(SAMPLE_DEFAULT);
  });

  it("caps leverage at the market's max and rounds to half steps", () => {
    expect(parseSample({ lev: "50" }, 15).leverage).toBe(15);
    expect(parseSample({ lev: "7.3" }).leverage).toBe(7.5);
    expect(parseSample({ lev: "0.5" }).leverage).toBe(SAMPLE_DEFAULT.leverage);
    expect(parseSample({}, 5).leverage).toBe(5);
    expect(parseSample({ margin: "5000" }).margin).toBe(5_000);
    expect(parseSample({ margin: "5" }).margin).toBe(SAMPLE_DEFAULT.margin);
  });
});

describe("sampleSeed", () => {
  it("is an isolated position opened at the mark, sized from margin × leverage", () => {
    const p = samplePosition({ symbol: "SOL", side: "long", leverage: 10, margin: 1_000 }, 125, market);
    expect(p.notional).toBe(10_000);
    expect(p.size).toBeCloseTo(80, 9);
    expect(p.collateral).toBe(1_000);
    expect(p.marginMode).toBe("isolated");
    expect(p.subaccountIndex).toBe(1);
    expect(p.maintenanceRate).toBeCloseTo(0.025, 9);
  });

  it("is a demo seed: it prices live, nobody owns it, and it holds as much again in cross for Shield", () => {
    const seed = sampleSeed({
      spec: { symbol: "SOL", side: "long", leverage: 10, margin: 1_000 },
      mark: 125,
      market,
      event,
      book: null,
      builderFeeBps: 0,
      flightRouted: false,
      defaultSlippageBps: 50,
      maxSlippageBps: 200,
      solUsd: 125,
    });
    expect(seed.demo).toBe(true);
    expect(seed.authority).toBe(SAMPLE_AUTHORITY);
    expect(isSampleSeed(seed)).toBe(true);
    expect(isSampleSeed({ authority: "9Rru1111111111111111111111111111111111" })).toBe(false);
    expect(seed.key).toBe("SOL-1");
    expect(seed.crossFreeCollateral).toBe(1_000);
    expect(seed.event.id).toBe(event.id);
    const t = timeoutTicket(contextOf(seed), { targetLeverage: 2 });
    expect(t.executable).toBe(true);
    expect(t.before.leverage).toBeCloseTo(10, 9);
  });
});
