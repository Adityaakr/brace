import { describe, expect, it } from "vitest";
import { kalshiPublicDisplay } from "./display";

describe("kalshiPublicDisplay", () => {
  it("is on by default and for any value that is not an off word", () => {
    expect(kalshiPublicDisplay({})).toBe(true);
    expect(kalshiPublicDisplay({ KALSHI_PUBLIC_DISPLAY: "1" })).toBe(true);
  });
  it("is off for 0, false, no and off, in any case and with spaces", () => {
    for (const v of ["0", "false", "NO", " off "]) expect(kalshiPublicDisplay({ KALSHI_PUBLIC_DISPLAY: v })).toBe(false);
  });
});
