import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SOURCE_LABEL, type CrowdSource } from "@/lib/crowd/types";
import { SourceBadge, SourceList } from "../_components/SourceBadge";
import { BRANDS, brandFor } from "./brands";

const ROOT = join(__dirname, "..", "..");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe("brands", () => {
  it("ships every mark it names, small enough to sit in a row", () => {
    for (const b of Object.values(BRANDS)) {
      const p = join(ROOT, "public", b.src);
      expect(existsSync(p), b.src).toBe(true);
      expect(readFileSync(p).length, b.src).toBeLessThan(8_000);
    }
  });

  it("has a mark for every crowd source", () => {
    for (const s of Object.keys(SOURCE_LABEL) as CrowdSource[]) {
      expect(brandFor(s)?.name, s).toBe(SOURCE_LABEL[s]);
      expect(brandFor(SOURCE_LABEL[s])?.name, s).toBe(SOURCE_LABEL[s]);
    }
  });

  it("reads source names as the calendar spells them", () => {
    const cases: [string, keyof typeof BRANDS][] = [
      ["Federal Reserve", "fed"],
      ["Federal Reserve G.17", "fed"],
      ["BLS", "bls"],
      ["BLS schedule", "bls"],
      ["BEA", "bea"],
      ["Census Bureau", "census"],
      ["University of Michigan", "umich"],
      ["ISM", "ism"],
      ["ECB", "ecb"],
      ["Bank of England", "boe"],
      ["Bank of Japan", "boj"],
      ["Bank of Canada", "boc"],
      ["Swiss National Bank", "snb"],
      ["TreasuryDirect", "treasury"],
      ["EIA", "eia"],
      ["NYSE holidays & hours", "nyse"],
      ["Phoenix market (SPCX)", "phoenix"],
      ["Phoenix margin docs", "phoenix"],
      ["DefiLlama unlocks", "defillama"],
      ["Deribit", "deribit"],
      ["ESPN", "espn"],
      ["Polymarket", "polymarket"],
      ["  hyperliquid ", "hyperliquid"],
    ];
    for (const [name, key] of cases) expect(brandFor(name), name).toBe(BRANDS[key]);
  });

  it("names nothing it has no official mark for, and never matches mid-word", () => {
    for (const n of ["US Department of Labor", "Micron investor relations", "College Football Playoff", "Fedex", "Bitcoinist", "", null, undefined]) {
      expect(brandFor(n), String(n)).toBeNull();
    }
  });
});

describe("SourceBadge", () => {
  it("puts the mark before the name, with the name as its alt text and read once", () => {
    const out = html(createElement(SourceBadge, { source: "polymarket" }));
    expect(out).toMatch(/<img src="\/brands\/polymarket.svg" alt="Polymarket" width="18" height="18" class="sm"\/>/);
    expect(out).toContain('<span aria-hidden="true">Polymarket</span>');
  });

  it("keeps a longer label readable and leaves the mark decorative beside it", () => {
    const out = html(createElement(SourceBadge, { source: "Phoenix market (SPCX)" }));
    expect(out).toContain('alt=""');
    expect(out).toContain("<span>Phoenix market (SPCX)</span>");
  });

  it("shows the mark alone with the name as alt text", () => {
    const out = html(createElement(SourceBadge, { source: "kalshi", label: "Kalshi", logoOnly: true }));
    expect(out).toContain('alt="Kalshi"');
    expect(out).not.toContain(">Kalshi<");
  });

  it("falls back to the plain name, with no dot or empty image, when there is no mark", () => {
    expect(html(createElement(SourceBadge, { source: "US Department of Labor" }))).toBe("US Department of Labor");
  });

  it("joins a list as a sentence", () => {
    const out = html(createElement(SourceList, { items: [{ source: "polymarket" }, { source: "hyperliquid" }, { source: "kalshi" }] }));
    expect(out.replace(/<[^>]+>/g, "")).toBe("Polymarket, Hyperliquid and Kalshi");
    expect(out.match(/<img /g)).toHaveLength(3);
  });
});
