import { describe, expect, it } from "vitest";
import { COUNTRY_CODES, foldName, searchCountries } from "./countries";

const opts = [
  { code: "CI", name: "Côte d’Ivoire" },
  { code: "DE", name: "Germany" },
  { code: "IO", name: "British Indian Ocean Territory" },
  { code: "IN", name: "India" },
  { code: "ID", name: "Indonesia" },
  { code: "TR", name: "Türkiye" },
  { code: "AE", name: "United Arab Emirates" },
];

describe("countries", () => {
  it("lists every ISO code once, two capital letters each", () => {
    expect(COUNTRY_CODES.length).toBe(249);
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length);
    for (const c of COUNTRY_CODES) expect(c).toMatch(/^[A-Z]{2}$/);
  });

  it("folds accents, case and apostrophes", () => {
    expect(foldName("Côte d’Ivoire")).toBe("cote divoire");
    expect(foldName(" TÜRKIYE ")).toBe("turkiye");
  });

  it("ranks an exact code, then name prefixes, then substrings", () => {
    expect(searchCountries(opts, "de").map((o) => o.code)).toEqual(["DE"]);
    expect(searchCountries(opts, "ind").map((o) => o.code)).toEqual(["IN", "ID", "IO"]);
    expect(searchCountries(opts, "arab").map((o) => o.code)).toEqual(["AE"]);
    expect(searchCountries(opts, "cote").map((o) => o.code)).toEqual(["CI"]);
    expect(searchCountries(opts, "turk").map((o) => o.code)).toEqual(["TR"]);
    expect(searchCountries(opts, "").length).toBe(opts.length);
  });
});
