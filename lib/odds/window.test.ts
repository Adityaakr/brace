import { describe, expect, it } from "vitest";
import { windowOdds } from "./engine";
import { liqDistance, marginStateOf } from "./distance";
import { quietTouch } from "./touch";
import { solLong20x } from "./fixtures";

describe("windowOdds (a World round's window, no release)", () => {
  it("is the quiet barrier touch over the window, with the inputs echoed", () => {
    const p = solLong20x();
    const w = windowOdds(p, 15, { annualVol: 0.7 });
    expect(w.distance).toBeCloseTo(liqDistance(marginStateOf(p)), 12);
    expect(w.odds).toBeCloseTo(quietTouch(w.distance, "long", 0.7, 15, w.inputs.tailDf), 12);
    expect(w.inputs.windowMinutes).toBe(15);
    expect(w.inputs.modelVersion).toMatch(/\S/);
  });

  it("grows with the window and is zero for an empty one", () => {
    const p = solLong20x();
    const five = windowOdds(p, 5).odds;
    const hour = windowOdds(p, 60).odds;
    expect(hour).toBeGreaterThan(five);
    expect(windowOdds(p, 0).odds).toBe(0);
  });
});
