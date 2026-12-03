import { describe, expect, it } from "vitest";
import { classifySymbol, jumpSdFor, MEASURED_EVENT_BETA, MEASURED_SOL_BETA } from "@/config/models";
import { eventBetaTable, lastPrints, measuredBeta, reaction, REACTIONS_META, reactionSentence } from "./index";

describe("measured reactions (Binance 1m, Jan 2025 – Nov 2026)", () => {
  it("reproduces the research report's study (section 6)", () => {
    const cpiSol = reaction("cpi", "SOL")!;
    expect(cpiSol.n).toBe(22);
    expect(cpiSol.median).toBeCloseTo(0.0208, 3);
    expect(cpiSol.quietMedian).toBeCloseTo(0.0085, 3);
    expect(cpiSol.ratio).toBeCloseTo(2.4, 1);
    // The brief's "one CPI print in four moves BTC more than 1.4% within the hour": 6 of 22.
    expect(reaction("cpi", "BTC")!.shareAbove14).toBeCloseTo(6 / 22, 3);
    expect(reaction("fomc", "SOL")!.median).toBeCloseTo(0.0196, 3);
    expect(reaction("jobs", "SOL")!.median).toBeCloseTo(0.0154, 3);
    expect(REACTIONS_META.source).toMatch(/Binance/);
  });

  it("aliases slate kinds and Phoenix symbols; unknown pairs are null", () => {
    expect(reaction("fomc-presser", "SOL-PERP")!.kind).toBe("fomc");
    expect(reaction("earnings", "SOL")).toBeNull();
    expect(reaction("cpi", "GBPUSD")).toBeNull();
  });

  it("last eight prints, oldest first, ending with the Nov 10 2026 CPI", () => {
    const p = lastPrints("cpi", "SOL");
    expect(p).toHaveLength(8);
    expect(p.at(-1)!.at).toBe("2026-11-10T13:30:00.000Z");
    expect(p.at(-1)!.excursion).toBeCloseTo(0.0251, 3);
    expect(p.map((x) => x.at)).toEqual([...p.map((x) => x.at)].sort());
  });

  it("one plain sentence for the event page", () => {
    expect(reactionSentence("cpi", "SOL")).toBe("In the hour after the last 22 CPI prints, SOL swung a median 2.1%, against 0.85% in a quiet hour.");
    expect(reactionSentence("earnings", "SOL")).toBeNull();
  });

  it("SOL moves about 2x BTC on prints, not the brief's 1.5x", () => {
    expect(measuredBeta("SOL")!).toBeGreaterThan(1.8);
    expect(measuredBeta("SOL")!).toBeLessThan(2.3);
    expect(measuredBeta("BTC")).toBe(1);
    const t = eventBetaTable();
    expect(t.cpi.BTC).toBe(1);
    expect(t.fomc.SOL).toBeGreaterThan(t.jobs.SOL);
  });
});

describe("model config reads the measured table", () => {
  it("ETH uses its measured per-event beta; SOL and BTC stay pinned to the brief", () => {
    expect(MEASURED_EVENT_BETA.cpi!.ETH).toBeCloseTo(1.8, 1);
    expect(jumpSdFor("ETH", classifySymbol("ETH"), "cpi")).toBeCloseTo(0.012 * MEASURED_EVENT_BETA.cpi!.ETH, 10);
    expect(jumpSdFor("SOL", "crypto", "jobs")).toBeCloseTo(0.018, 10);
    expect(jumpSdFor("BTC", "crypto", "cpi")).toBeCloseTo(0.012, 10);
    expect(MEASURED_SOL_BETA).toBeGreaterThan(1.8);
    // Kinds outside the study keep vol scaling.
    expect(jumpSdFor("ETH", "crypto", "gdp")).toBeGreaterThan(0);
  });
});
