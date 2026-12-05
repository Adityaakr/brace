import { describe, expect, it } from "vitest";
import { formatElapsed, OPENING_PHRASES, scrambleFrame, summaryLine } from "./reasoning";

describe("formatElapsed", () => {
  it("shows tenths under a minute, floored so the clock never runs ahead", () => {
    expect(formatElapsed(0)).toBe("0.0s");
    expect(formatElapsed(4_249)).toBe("4.2s");
    expect(formatElapsed(9_500)).toBe("9.5s");
    expect(formatElapsed(59_999)).toBe("59.9s");
  });
  it("switches to minutes and padded seconds from a minute on", () => {
    expect(formatElapsed(60_000)).toBe("1m 00s");
    expect(formatElapsed(64_900)).toBe("1m 04s");
    expect(formatElapsed(3_725_000)).toBe("62m 05s");
  });
  it("treats negative and non-finite input as zero (a clock skewed by a restore)", () => {
    expect(formatElapsed(-50)).toBe("0.0s");
    expect(formatElapsed(Number.NaN)).toBe("0.0s");
  });
});

describe("scrambleFrame", () => {
  const zero = () => 0;
  it("settles the target left to right and keeps its length", () => {
    const t = "Reading the market";
    expect(scrambleFrame(t, 0, zero)).toBe("aaaaaaa aaa aaaaaa");
    expect(scrambleFrame(t, 0.5, zero)).toBe("Reading t" + "aa aaaaaa");
    for (const p of [0, 0.1, 0.33, 0.9]) expect(scrambleFrame(t, p).length).toBe(t.length);
  });
  it("keeps spaces as spaces so words hold their shape", () => {
    const f = scrambleFrame("a b c", 0);
    expect(f[1]).toBe(" ");
    expect(f[3]).toBe(" ");
  });
  it("returns the target exactly once done, and clamps progress", () => {
    expect(scrambleFrame("Opening the event", 1)).toBe("Opening the event");
    expect(scrambleFrame("Opening the event", 7)).toBe("Opening the event");
    expect(scrambleFrame("abc", -1, zero)).toBe("aaa");
    expect(scrambleFrame("", 0.5)).toBe("");
  });
});

describe("summaryLine", () => {
  it("counts sources and the time taken", () => {
    expect(summaryLine(3, 3, 9_500)).toBe("Used 3 sources · 9.5s");
    expect(summaryLine(1, 2, 4_100)).toBe("Used 1 source · 4.1s");
  });
  it("falls back to steps, then to the time alone", () => {
    expect(summaryLine(0, 2, 4_100)).toBe("Read 2 steps · 4.1s");
    expect(summaryLine(0, 1, 1_000)).toBe("Read 1 step · 1.0s");
    expect(summaryLine(0, 0, 3_000)).toBe("Thought for 3.0s");
  });
  it("leaves the time out for answers saved before it was measured, and says nothing with nothing to say", () => {
    expect(summaryLine(2, 2, undefined)).toBe("Used 2 sources");
    expect(summaryLine(0, 0, undefined)).toBe("");
    expect(summaryLine(0, 0, 0)).toBe("");
  });
});

it("opens on phrases that never repeat the Thinking label", () => {
  expect(OPENING_PHRASES.length).toBeGreaterThan(1);
  expect(OPENING_PHRASES).not.toContain("Thinking");
});
