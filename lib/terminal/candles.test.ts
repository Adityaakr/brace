import { describe, expect, it } from "vitest";
import { FIT_AHEAD_BARS, FIT_HISTORY, FUTURE_DAYS, fitRange, futureTimes, localSec, localTimes, logicalOf, TF_SEC, tfReaching } from "./candles";

const NOW = Date.UTC(2026, 11, 5, 12) / 1000;
const FED_END = Date.UTC(2026, 11, 9, 20) / 1000; // 2:00 PM ET release + 60 min

describe("the chart's future axis", () => {
  it("runs whitespace bars on the timeframe's grid FUTURE_DAYS ahead, starting after the last bar", () => {
    for (const tf of ["1m", "5m", "15m", "1h", "4h", "1d"] as const) {
      const step = TF_SEC[tf];
      const lastT = Math.floor(NOW / step) * step;
      const t = futureTimes(lastT, step, NOW);
      expect(t[0]).toBe(lastT + step);
      expect(t.every((x, i) => i === 0 || x - t[i - 1]! === step)).toBe(true);
      expect(t[t.length - 1]!).toBeGreaterThanOrEqual(NOW + FUTURE_DAYS * 86_400 - step);
      expect(t.length).toBe(Math.floor((FUTURE_DAYS * 86_400 + NOW - lastT) / step));
      // Every release in the next two weeks has a coordinate on the whitespace grid.
      const bars = [{ t: lastT - step }, { t: lastT }];
      expect(logicalOf(bars, FED_END, step)).toBeLessThanOrEqual(1 + t.length);
    }
    expect(futureTimes(NOW, 60, NOW).length).toBe(FUTURE_DAYS * 1440); // 20,160 at 1m: cheap whitespace
  });

  it("opens on the last 140 bars, widening to the next release only while candles stay readable", () => {
    const at = (tf: keyof typeof TF_SEC) => {
      const step = TF_SEC[tf];
      return fitRange(600, Math.floor(NOW / step) * step, step, FED_END);
    };
    // 4 days 8 hours out: in view on 1h, 4h and 1d; an edge chip on 1m, 5m and 15m.
    expect(at("1h")).toMatchObject({ from: 460, nextInView: true });
    expect(at("1h").to).toBeGreaterThan(600 + 104);
    expect(at("4h").nextInView).toBe(true);
    expect(at("1d").nextInView).toBe(true);
    for (const tf of ["1m", "5m", "15m"] as const) expect(at(tf)).toEqual({ from: 460, to: 614, nextInView: false });
    // Two days out, 15m fits it (192 bars ahead, under 2x the history).
    expect(fitRange(600, NOW, 900, NOW + 2 * 86_400).nextInView).toBe(true);
    expect(fitRange(600, NOW, 900, null)).toEqual({ from: 460, to: 614, nextInView: false });
    expect(fitRange(40, NOW, 900, null).from).toBe(0);
    expect(FIT_HISTORY).toBe(140);
  });

  it("keeps local times strictly increasing across a DST fold", () => {
    expect(localTimes([10, 20, 30], localSec(20))).toEqual([localSec(30)]);
    const t = localTimes([1, 2, 3, 4]);
    expect(t.every((x, i) => i === 0 || x > t[i - 1]!)).toBe(true);
  });
});

describe("tfReaching: the timeframe an edge chip switches to", () => {
  it("is the finest timeframe whose reach covers the release", () => {
    const H = 3600;
    expect(tfReaching(2 * H)).toBe("1m"); // 120 bars ahead
    expect(tfReaching(4.3 * 24 * H)).toBe("1h"); // 15m would need ~413 bars
    expect(tfReaching(2.5 * 24 * H)).toBe("15m"); // 240 bars
    expect(tfReaching(14 * 24 * H)).toBe("4h");
    expect(tfReaching(400 * 24 * H)).toBe(null);
    expect(FIT_AHEAD_BARS).toBe(280);
  });
});
