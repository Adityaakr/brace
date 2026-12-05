import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "../manifest";
import { BRAND_NAME, BRAND_SHORT, MARK, MARK_TONE, markSvg } from "./brand";
import { SITE_TITLE } from "./headline";

const ROOT = join(__dirname, "..", "..");
const file = (p: string) => readFileSync(join(ROOT, p));

/** Every number in a path's d attribute. */
const coords = (d: string) => (d.match(/-?\d*\.?\d+/g) ?? []).map(Number);

describe("brand", () => {
  it("names the product Brace Markets, with Brace as the short form", () => {
    expect(BRAND_NAME).toBe("Brace Markets");
    expect(BRAND_NAME.startsWith(BRAND_SHORT)).toBe(true);
    expect(SITE_TITLE.startsWith(`${BRAND_NAME}: `)).toBe(true);
  });

  it("keeps the icon weight on whole pixels at 16 px (even units on the 32 grid)", () => {
    for (const d of [MARK.bracketsIcon, MARK.diamondIcon]) {
      for (const n of coords(d)) expect(n % 2, `${n} in ${d}`).toBe(0);
    }
  });

  it("keeps the mark inside its 4..28 box and the diamond clear of the stems", () => {
    for (const d of Object.values(MARK)) for (const n of coords(d)) expect(n >= 4 && n <= 28, `${n}`).toBe(true);
    const stemInner = 7.5;
    const diamondLeft = Math.min(...coords(MARK.diamond).filter((_, i) => i % 2 === 0));
    expect(diamondLeft - stemInner).toBeGreaterThanOrEqual(2);
  });

  it("builds tone, mono and tile variants", () => {
    expect(markSvg()).toContain(`fill="${MARK_TONE.dark.ink}"`);
    expect(markSvg({ tone: "light" })).toContain(MARK_TONE.light.stops[0]![1]);
    const mono = markSvg({ mono: "#000" });
    expect(mono).not.toContain("linearGradient");
    expect(mono.match(/fill="#000"/g)).toHaveLength(2);
    expect(markSvg({ tile: "round" })).toContain('viewBox="0 0 32 32"');
    expect(markSvg({ tile: "round" })).toContain(MARK.bracketsIcon);
    expect(markSvg({ id: "x" })).toContain('url(#x)');
  });

  it("matches the committed icon files (run `pnpm brand` after changing brand.ts)", () => {
    expect(file("app/icon.svg").toString()).toBe(`${markSvg({ tile: "round" })}\n`);
    expect(file("public/brand/mark.svg").toString()).toBe(`${markSvg({ tone: "dark" })}\n`);
    expect(file("public/brand/mark-light.svg").toString()).toBe(`${markSvg({ tone: "light" })}\n`);
    expect(file("public/brand/mark-mono-white.svg").toString()).toBe(`${markSvg({ mono: "#ffffff" })}\n`);
    expect(file("public/brand/mark-mono-black.svg").toString()).toBe(`${markSvg({ mono: "#0e0e0e" })}\n`);
  });

  it("ships a favicon.ico with 16, 32 and 48 px PNG images", () => {
    const ico = file("app/favicon.ico");
    expect(ico.readUInt16LE(2)).toBe(1);
    const n = ico.readUInt16LE(4);
    const sizes = Array.from({ length: n }, (_, i) => ico.readUInt8(6 + 16 * i));
    expect(sizes).toEqual([16, 32, 48]);
    for (let i = 0; i < n; i++) {
      const at = ico.readUInt32LE(6 + 16 * i + 12);
      expect(ico.subarray(at, at + 4).toString("latin1")).toBe("\x89PNG");
    }
  });

  it("points the manifest at icons that exist, at their stated sizes", () => {
    const m = manifest();
    expect(m.name).toBe(BRAND_NAME);
    expect(m.short_name).toBe(BRAND_SHORT);
    expect(m.icons?.some((i) => i.purpose === "maskable")).toBe(true);
    for (const icon of m.icons ?? []) {
      const png = file(`public${icon.src}`);
      // PNG IHDR: width and height, big-endian, at bytes 16 and 20.
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.src).toBe(icon.sizes);
    }
  });
});
