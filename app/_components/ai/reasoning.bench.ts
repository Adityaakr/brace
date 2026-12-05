/**
 * The thinking indicator's per-frame work: the clock's text (10 a second) and
 * a scramble frame (~30 a second for 450 ms per new step).
 *
 *   pnpm bench app/_components/ai
 */
import { expect, it } from "vitest";
import { measure, report } from "@/lib/perf/bench";
import { formatElapsed, scrambleFrame, summaryLine } from "./reasoning";

it("thinking indicator frames", () => {
  let ms = 0;
  const results = [
    measure("formatElapsed (clock tick)", () => formatElapsed((ms += 100)), { calls: 20_000 }),
    measure("scrambleFrame (27-char step, mid-transition)", () => scrambleFrame("Running the liq-odds model", 0.4), { calls: 20_000 }),
    measure("summaryLine", () => summaryLine(3, 3, 9_500), { calls: 20_000 }),
  ];
  console.log(report(results));
  for (const r of results) expect(r.p50Ms).toBeLessThan(0.05);
});
