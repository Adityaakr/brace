import { describe, expect, it } from "vitest";
import { REFERENCES } from "./references";

describe("landing references", () => {
  it("quotes each source exactly, inside its recorded sentence", () => {
    for (const r of REFERENCES) {
      const bare = r.quote.replace(/^…/, "").replace(/…$/, "");
      expect(bare.length).toBeGreaterThan(10);
      expect(r.excerpt).toContain(bare);
      // A quote that is not cut starts its sentence or matches it whole.
      if (!r.quote.startsWith("…")) expect(r.excerpt.includes(` ${bare}`) || r.excerpt.startsWith(bare)).toBe(true);
    }
  });

  it("links every reference to its original source over https, once", () => {
    const hrefs = REFERENCES.map((r) => r.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const h of hrefs) expect(new URL(h).protocol).toBe("https:");
  });

  it("names who said it, their role, the source and a date", () => {
    for (const r of REFERENCES) {
      expect(r.who && r.role && r.source && r.context).toBeTruthy();
      expect(r.date).toMatch(/\b20\d\d\b/);
    }
  });
});
