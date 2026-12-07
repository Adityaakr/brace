import { describe, expect, it } from "vitest";
import { placeTags } from "./tagLayout";

const overlaps = (a: { left: number; w: number; row: number }, b: { left: number; w: number; row: number }) =>
  a.row === b.row && a.left < b.left + b.w && b.left < a.left + a.w;

describe("chart release tags", () => {
  it("pins a lone tag just right of its line", () => {
    const [t] = placeTags([{ x: 100, full: 90, short: 30 }], 800);
    expect(t).toEqual({ left: 105, short: false, row: 0, hidden: false });
  });

  it("puts a tag left of its line near the plot's right edge", () => {
    const [t] = placeTags([{ x: 780, full: 90, short: 30 }], 800);
    expect(t!.left + 90).toBeLessThanOrEqual(775);
    expect(t!.row).toBe(0);
  });

  it("keeps two close releases on one row, the second on the far side or short, before stacking", () => {
    // Fed and CPI 60 px apart: CPI cannot fit right of Fed's full tag, so it goes short or flips.
    const out = placeTags(
      [
        { x: 100, full: 110, short: 28 },
        { x: 160, full: 110, short: 30 },
      ],
      800,
    );
    expect(out.every((o) => !o.hidden)).toBe(true);
    const boxes = out.map((o, i) => ({ left: o.left, w: o.short ? [28, 30][i]! : 110, row: o.row }));
    expect(overlaps(boxes[0]!, boxes[1]!)).toBe(false);
  });

  it("never overlaps, never leaves the plot, and uses at most two rows", () => {
    const tags = Array.from({ length: 12 }, (_, i) => ({ x: 40 + i * 22, full: 100, short: 32 }));
    const out = placeTags(tags, 600);
    const boxes = out.map((o, i) => ({ left: o.left, w: o.short ? tags[i]!.short : tags[i]!.full, row: o.row, hidden: o.hidden }));
    for (const b of boxes.filter((b) => !b.hidden)) {
      expect(b.row).toBeLessThan(2);
      expect(b.left).toBeGreaterThanOrEqual(0);
      expect(b.left + b.w).toBeLessThanOrEqual(600);
    }
    const shown = boxes.filter((b) => !b.hidden);
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) expect(overlaps(shown[i]!, shown[j]!)).toBe(false);
    expect(boxes.some((b) => b.hidden)).toBe(true);
  });
});
