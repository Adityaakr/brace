import { expect, it } from "vitest";
import { calendar } from "@/lib/calendar";
import { measure, report } from "@/lib/perf/bench";
import type { AssetClass } from "@/lib/types";
import { movesSummary, weekDays } from "./week";

/** Baseline: the obvious version, a fresh Intl.DateTimeFormat for every row's New York day. */
function weekDaysNaive(rows: { at: number }[], now: number) {
  const key = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
  const days = Array.from({ length: 7 }, (_, i) => key(now + i * 86_400_000));
  return days.map((d) => rows.filter((r) => key(r.at) === d));
}

it("Events section benchmarks", () => {
  const now = Date.UTC(2026, 11, 4, 15);
  // The landing's input: every calendar row in the next 8 days (the page keeps medium and up).
  const rows = calendar({ now, from: now - 2 * 3_600_000, to: now + 8 * 86_400_000 });
  const classes: AssetClass[] = ["crypto", "equities", "fx", "commodities"];
  // Phoenix's 115 perps, by class, with open interest.
  const markets = Array.from({ length: 115 }, (_, i) => ({ symbol: `M${i}`, assetClass: classes[i % 4]!, oiUsd: (i * 7919) % 1000 }));
  const results = [
    measure(`weekDays, ${rows.length} rows (one shared formatter)`, () => weekDays(rows, now), { calls: 2000 }),
    measure(`weekDays baseline (formatter per row)`, () => weekDaysNaive(rows, now), { calls: 200 }),
    measure("movesSummary × 6 rows, 115 markets", () => rows.slice(0, 6).map((r) => movesSummary(r, markets)), { calls: 2000 }),
  ];
  console.log("\n" + report(results));
  expect(results[0]!.meanMs).toBeLessThan(results[1]!.meanMs);
});
