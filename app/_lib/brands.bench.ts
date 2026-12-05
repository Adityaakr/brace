import { createElement as h, Fragment } from "react";
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { measure, report } from "@/lib/perf/bench";
import { SourceBadge } from "../_components/SourceBadge";
import { BRANDS, brandFor } from "./brands";

/** Source names as an events page spells them: calendar sources and crowd ids, 60 rows. */
const NAMES = [
  "Federal Reserve",
  "BLS",
  "BEA",
  "Census Bureau",
  "University of Michigan",
  "TreasuryDirect",
  "Phoenix market (SPCX)",
  "DefiLlama unlocks",
  "Deribit",
  "ESPN",
  "polymarket",
  "hyperliquid",
  "US Department of Labor",
  "Micron investor relations",
  "College Football Playoff",
];
const ROWS = Array.from({ length: 60 }, (_, i) => NAMES[i % NAMES.length]!);

/** Baseline: the same lookup with no memo, a linear prefix scan per call. */
const PREFIXES = Object.entries(BRANDS)
  .map(([k, v]) => [v.name.toLowerCase(), k] as const)
  .sort((a, b) => b[0].length - a[0].length);
function scan(name: string) {
  const key = name.trim().toLowerCase();
  for (const [p, k] of PREFIXES) if (key === p || (key.startsWith(p) && !/[a-z0-9]/.test(key[p.length]!))) return BRANDS[k as keyof typeof BRANDS];
  return null;
}

it("source mark benchmarks", () => {
  const plain = () => renderToString(h(Fragment, null, ROWS.map((n, i) => h("span", { key: i }, n))));
  const badges = () => renderToString(h(Fragment, null, ROWS.map((n, i) => h(SourceBadge, { key: i, source: n }))));
  const results = [
    measure("resolve 60 source names, uncached prefix scan (baseline)", () => ROWS.map(scan), { calls: 2000 }),
    measure("resolve 60 source names, brandFor memo (shipped)", () => ROWS.map(brandFor), { calls: 2000 }),
    measure("renderToString 60 plain source names (before)", plain, { calls: 500 }),
    measure(`renderToString 60 SourceBadges (after, ${(badges().length / 1024).toFixed(1)} KB vs ${(plain().length / 1024).toFixed(1)} KB)`, badges, { calls: 500 }),
  ];
  console.log("\n" + report(results));
  expect(results[1]!.p50Ms).toBeLessThan(results[0]!.p50Ms);
});
