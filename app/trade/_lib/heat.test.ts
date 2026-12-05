import { describe, expect, it } from "vitest";
import { ladderSteps, ptsOf, sameLev, times } from "./heat";

describe("ladderSteps (deck heat table columns)", () => {
  it("keeps the standard steps under the max, then the max", () => {
    expect(ladderSteps(25, 10)).toEqual([2, 5, 10, 20, 25]);
    expect(ladderSteps(100, 20)).toEqual([5, 10, 20, 50, 100]);
    expect(ladderSteps(5, 5)).toEqual([2, 5]);
  });

  it("always holds the ticket's own leverage, in order", () => {
    expect(ladderSteps(25, 7)).toEqual([2, 5, 7, 10, 20, 25]);
    expect(ladderSteps(25, 12.34)).toEqual([2, 5, 10, 12.3, 20, 25]);
  });

  it("never grows past six columns, dropping the lowest standard step", () => {
    const s = ladderSteps(100, 33);
    expect(s).toHaveLength(6);
    expect(s).toContain(33);
    expect(s.at(-1)).toBe(100);
    expect(ladderSteps(100, 3)).toEqual([3, 5, 10, 20, 50, 100]);
  });

  it("caps the ticket's leverage at the market max and ignores leverage under 1x", () => {
    expect(ladderSteps(20, 40)).toEqual([2, 5, 10, 20]);
    expect(ladderSteps(20, 0.5)).toEqual([2, 5, 10, 20]);
  });

  it("matches columns to the tenth", () => {
    expect(sameLev(10, 10.04)).toBe(true);
    expect(sameLev(10, 10.1)).toBe(false);
  });
});

describe("deck wording helpers", () => {
  it("formats multiples of the typical move", () => {
    expect(times(4.83)).toBe("4.8×");
    expect(times(12.6)).toBe("13×");
  });
  it("formats probability changes in points", () => {
    expect(ptsOf(0.021)).toBe("+2.1 pts");
    expect(ptsOf(-0.12)).toBe("−12 pts");
    expect(ptsOf(0)).toBe("±0.0 pts");
  });
});
