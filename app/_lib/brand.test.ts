import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "../manifest";
import { BRAND_NAME, BRAND_SHORT, MARK_H, MARK_PATH, MARK_TONE, MARK_W, TILE, markSvg } from "./brand";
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

  it("draws the mark as one closed outline inside its box", () => {
    expect(MARK_PATH.match(/M/g)).toHaveLength(1);
    expect(MARK_PATH.endsWith("Z")).toBe(true);
    const n = coords(MARK_PATH);
    const xs = n.filter((_, i) => i % 2 === 0);
    const ys = n.filter((_, i) => i % 2 === 1);
    expect(Math.min(...xs)).toBe(0);
    expect(Math.max(...xs)).toBe(MARK_W);
    expect(Math.min(...ys)).toBe(0);
    expect(Math.max(...ys)).toBe(MARK_H);
  });

  it("centres the mark in the app-icon tile", () => {
    const t = markSvg({ tile: "round" });
    const [, tx, ty, k] = t.match(/translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+)\)/)!.map(Number);
    expect(tx! * 2 + MARK_W * k!).toBeCloseTo(32, 1);
    expect(ty! * 2 + MARK_H * k!).toBeCloseTo(32, 1);
    expect(MARK_W * k!).toBeCloseTo(TILE.markWidth, 1);
  });

  it("builds tone, mono and tile variants", () => {
    expect(markSvg()).toContain(MARK_TONE.dark.stops.at(-1)![1]);
    expect(markSvg({ tone: "light" })).toContain(`fill="${MARK_TONE.light.ink}"`);
    expect(markSvg({ tone: "light" })).not.toContain("linearGradient");
    const mono = markSvg({ mono: "#000" });
    expect(mono).not.toContain("linearGradient");
    expect(mono.match(/fill="#000"/g)).toHaveLength(1);
    expect(markSvg({ tile: "round" })).toContain('viewBox="0 0 32 32"');
    expect(markSvg({ tile: "round" })).toContain(MARK_PATH);
    expect(markSvg({ size: 20 })).toContain('height="20"');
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
