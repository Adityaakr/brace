import { describe, expect, it } from "vitest";
import { mulberry32, normalSampler } from "@/lib/odds/montecarlo";
import { ewmaVol, measureVol, toSeries, volChoice, type Series } from "./vol";

const NOW = Date.UTC(2026, 11, 5, 12);
const MIN = 60_000;

/** A random-walk mark series at `vol` (annual), one bar every `minutes`, ending at NOW. */
function walk(vol: number, minutes: number, bars: number, seed = 1, endAt = NOW): Series {
  const g = normalSampler(mulberry32(seed));
  const s = vol * Math.sqrt(minutes / (365 * 1440));
  const t = new Float64Array(bars);
  const c = new Float64Array(bars);
  let p = 100;
  for (let i = 0; i < bars; i++) {
    t[i] = endAt - (bars - 1 - i) * minutes * MIN;
    p *= Math.exp(s * g());
    c[i] = p;
  }
  return { t, c, minutes };
}

describe("live EWMA vol", () => {
  it("recovers the vol a series was simulated at, from 1m and 15m bars alike", () => {
    const fine = ewmaVol([walk(0.8, 1, 9_900, 3)], NOW)!;
    expect(fine.annualVol).toBeGreaterThan(0.76);
    expect(fine.annualVol).toBeLessThan(0.84);
    const coarse = ewmaVol([walk(0.8, 15, 2_800, 4)], NOW)!;
    expect(coarse.annualVol).toBeGreaterThan(0.7);
    expect(coarse.annualVol).toBeLessThan(0.9);
    expect(fine).toMatchObject({ method: "ewma", halfLifeDays: 3, lookbackDays: 30, bars: "1m" });
  });

  it("weights the recent week: a calm month then a wild week reads close to the wild week", () => {
    const fineStart = NOW - 9_900 * MIN;
    const calm = walk(0.4, 15, 2_200, 5, fineStart);
    const wild = walk(1.4, 1, 9_900, 6);
    const v = ewmaVol([calm, wild], NOW)!;
    expect(v.bars).toBe("1m+15m");
    expect(v.annualVol).toBeGreaterThan(1.15);
    expect(v.annualVol).toBeLessThan(1.4);
  });

  it("returns null under three days of history, and clips data errors", () => {
    expect(ewmaVol([walk(0.8, 1, 2_000)], NOW)).toBeNull();
    const s = walk(0.6, 1, 9_000, 7);
    const clean = ewmaVol([s], NOW)!.annualVol;
    s.c[8_990] = s.c[8_989]! * 5; // a bad tick
    s.c[8_991] = s.c[8_989]!;
    expect(ewmaVol([s], NOW)!.annualVol).toBeLessThan(clean * 6);
  });

  it("parses Phoenix bars into a compact mark series and measures through an injected fetcher", async () => {
    const s = toSeries([{ time: 2, markClose: 10 }, { time: 1, close: 9 }, { time: 3 }], 1);
    expect(Array.from(s.t)).toEqual([1, 2]);
    expect(Array.from(s.c)).toEqual([9, 10]);
    const sim = walk(0.9, 1, 9_900, 8);
    const calls: string[] = [];
    const est = await measureVol("sol", NOW, async (sym, tf) => {
      calls.push(`${sym}:${tf}`);
      return tf === "1m" ? Array.from(sim.t, (t, i) => ({ time: t, markClose: sim.c[i] })) : [];
    });
    expect(calls.sort()).toEqual(["SOL:15m", "SOL:1m"]);
    expect(est!.annualVol).toBeGreaterThan(0.85);
    expect(est!.annualVol).toBeLessThan(0.95);
  });

  it("falls back to config vol, labelled", () => {
    expect(volChoice("SOL", "crypto", null)).toEqual({ annualVol: 0.7, volSource: "config" });
    const live = volChoice("SOL", "crypto", { annualVol: 1.2, method: "ewma", halfLifeDays: 3, lookbackDays: 30, samples: 9, bars: "1m", asOf: NOW, mark: 57 });
    expect(live.volSource).toBe("realized");
    expect(live.mark).toBe(57);
    expect(live.vol).not.toHaveProperty("mark");
    expect(live.annualVol).toBe(1.2);
    expect(live.vol?.method).toBe("ewma");
  });
});
