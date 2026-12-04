import { describe, expect, it } from "vitest";
import { roughDigits, roughLiqPrice } from "./risk";

describe("roughLiqPrice / roughDigits (the deck's liquidation note)", () => {
  it("quotes the price against the side at three significant digits", () => {
    expect(roughLiqPrice(66.58, 0.045, "long")).toBe(63.6);
    expect(roughLiqPrice(66.58, 0.045, "short")).toBe(69.6);
    expect(roughLiqPrice(104_499, 0.045, "long")).toBe(99_800);
    expect(roughDigits(63.6)).toBe(1);
    expect(roughDigits(99_800)).toBe(0);
    expect(roughDigits(0.0123)).toBe(4);
  });

  it("has nothing to quote at zero, below it, or without a mark", () => {
    // A 1x long: the distance can round to a hair over or under 1.
    expect(roughLiqPrice(66.58, 1 + Number.EPSILON, "long")).toBeNull();
    expect(roughLiqPrice(66.58, 1 - Number.EPSILON, "long")).toBeNull();
    expect(roughLiqPrice(66.58, (1 - 1 / 60) / (1 - 1 / 60), "long")).toBeNull();
    expect(roughLiqPrice(null, 0.05, "long")).toBeNull();
    expect(roughLiqPrice(0, 0.05, "long")).toBeNull();
    expect(roughLiqPrice(-5, 0.05, "short")).toBeNull();
    expect(roughLiqPrice(66.58, null, "short")).toBeNull();
    expect(roughLiqPrice(66.58, Infinity, "short")).toBeNull();
    expect(roughDigits(0)).toBe(0);
    expect(roughDigits(Number.NaN)).toBe(0);
  });
});
