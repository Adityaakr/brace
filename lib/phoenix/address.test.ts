import { describe, expect, it } from "vitest";
import { isAddress, parseAddress, shortAddress } from "./address";

describe("address", () => {
  it("accepts real Solana pubkeys", () => {
    expect(isAddress("J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH")).toBe(true);
    expect(isAddress("11111111111111111111111111111111")).toBe(true);
    expect(isAddress("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih")).toBe(true);
  });

  it("rejects non-base58, wrong length and junk", () => {
    expect(isAddress("0OIl" + "a".repeat(40))).toBe(false);
    expect(isAddress("abc")).toBe(false);
    expect(isAddress("J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrHx")).toBe(false);
    expect(isAddress("")).toBe(false);
  });

  it("parseAddress trims and returns null on bad input", () => {
    expect(parseAddress("  J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH \n")).toBe(
      "J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH",
    );
    expect(parseAddress("nope")).toBeNull();
    expect(parseAddress(undefined)).toBeNull();
  });

  it("shortens for display", () => {
    expect(shortAddress("J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH")).toBe("J7cQ…NbrH");
  });
});
