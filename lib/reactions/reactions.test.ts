import { describe, expect, it } from "vitest";
import { classifySymbol, FITTED_JUMP, JUMP_FLOOR, jumpFor, jumpSdFor, MEASURED_EVENT_BETA, MEASURED_SOL_BETA, MIN_FIT_RELEASES, priorJumpSd, TOUCH_JUMP_FACTOR } from "@/config/models";
import jumpsFile from "@/docs/calibration/jumps-2026-12-03.json";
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
  it("ETH's prior uses its measured per-event beta; SOL and BTC priors stay pinned to the brief", () => {
    expect(MEASURED_EVENT_BETA.cpi!.ETH).toBeCloseTo(1.8, 1);
    expect(priorJumpSd("ETH", classifySymbol("ETH"), "cpi")).toBeCloseTo(0.012 * MEASURED_EVENT_BETA.cpi!.ETH, 10);
    expect(priorJumpSd("SOL", "crypto", "jobs")).toBeCloseTo(0.018, 10);
    expect(priorJumpSd("BTC", "crypto", "cpi")).toBeCloseTo(0.012, 10);
    expect(MEASURED_SOL_BETA).toBeGreaterThan(1.8);
    // Kinds outside the study keep vol scaling.
    expect(jumpSdFor("ETH", "crypto", "gdp")).toBeGreaterThan(0);
  });

  it("v2 jumps: each fit from the backtest × the touch factor, floored at half the prior, BTC's fit scaled for other crypto", () => {
    expect(TOUCH_JUMP_FACTOR).toBe(1.3);
    expect(jumpFor("SOL", "crypto", "cpi")).toEqual({ sd: expect.closeTo(0.01389 * 1.3, 12), source: "fitted" });
    // 0.644% × 1.3 = 0.84% is still under half the brief's 1.8%.
    expect(jumpFor("SOL", "crypto", "jobs")).toEqual({ sd: expect.closeTo(0.009, 12), source: "floor" });
    expect(jumpFor("BTC", "crypto", "jobs")).toEqual({ sd: expect.closeTo(0.0076 * 1.3, 12), source: "fitted" });
    expect(jumpFor("ETH", "crypto", "cpi")).toEqual({ sd: expect.closeTo(0.01675 * 1.3, 12), source: "fitted" });
    const avax = jumpFor("AVAX", "crypto", "cpi");
    expect(avax.source).toBe("scaled");
    expect(avax.sd).toBeGreaterThanOrEqual(JUMP_FLOOR * priorJumpSd("AVAX", "crypto", "cpi"));
    expect(jumpFor("SOL", "crypto", "pce").source).toBe("prior");
    expect(jumpFor("NVDA", "equities", "earnings", "NVDA")).toEqual({ sd: 0.06, source: "prior" });
    for (const s of ["SOL", "BTC", "ETH", "AVAX", "GOLD"]) for (const k of ["jobs", "cpi", "fomc"] as const) {
      const c = classifySymbol(s);
      expect(jumpSdFor(s, c, k)).toBeGreaterThanOrEqual(JUMP_FLOOR * priorJumpSd(s, c, k) - 1e-15);
    }
  });

  it("the inline fitted table matches docs/calibration (fits with 7+ releases)", () => {
    const want: Record<string, Record<string, number>> = {};
    for (const [sym, kinds] of Object.entries(jumpsFile.bySymbol as Record<string, Record<string, { events: number; jumpSd: number }>>)) {
      for (const [k, v] of Object.entries(kinds)) if (v.events >= MIN_FIT_RELEASES && v.jumpSd > 0) (want[sym] ??= {})[k] = v.jumpSd;
    }
    expect(FITTED_JUMP).toEqual(want);
  });
});
