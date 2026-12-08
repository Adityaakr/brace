import { describe, expect, it } from "vitest";
import { HEADLINE, HEADLINE_SECOND, HERO_FLIPS, HERO_HEADLINE } from "./headline";

describe("headline", () => {
  it("opens the hero's flips on the line itself", () => {
    expect(HERO_FLIPS[0]).toEqual({ verb: HERO_HEADLINE.word, rest: HERO_HEADLINE.rest });
    expect(`${HERO_FLIPS[0].verb} ${HERO_FLIPS[0].rest}`).toBe(HEADLINE_SECOND);
    expect(HEADLINE).toBe("Stay leveraged. Hedge all the news.");
  });

  it("flips through sentences: a capitalised verb, a rest that ends in a full stop, no repeats in a row", () => {
    HERO_FLIPS.forEach((f, i) => {
      expect(f.verb).toMatch(/^[A-Z][a-z]+$/);
      expect(f.rest).toMatch(/^\S.*\.$/);
      const next = HERO_FLIPS[(i + 1) % HERO_FLIPS.length];
      expect(`${next.verb} ${next.rest}`).not.toBe(`${f.verb} ${f.rest}`);
    });
  });

  it("keeps 'Protect your positions.' the widest phrasing (the hero's row breaks are set from it)", () => {
    const len = (f: (typeof HERO_FLIPS)[number]) => f.verb.length + 1 + f.rest.length;
    const widest = Math.max(...HERO_FLIPS.map(len));
    expect(len(HERO_FLIPS[1])).toBe(widest);
  });
});
