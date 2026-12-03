import { expect, it } from "vitest";
import { measure, report } from "@/lib/perf/bench";
import { computeLiqOdds } from "./engine";
import { JOBS_TEST_EVENT, solLong20x } from "./fixtures";
import { monteCarloTouch } from "./montecarlo";
import { eventTouch, quietTouch } from "./touch";
import { distanceForOdds } from "./solve";

const d = (1 / 20 - 0.02) / 0.98;
const model = { annualVol: 0.7, jump: [{ weight: 1, mean: 0, sd: 0.018 }] };
const window = { minutes: 90, releaseAt: 30 };
const position = solLong20x();

it("odds engine benchmarks", () => {
  const results = [
    measure("baseline: Monte Carlo 200k paths (brief's method)", () => monteCarloTouch(d, "long", model, window, { paths: 200_000 }), { calls: 3, warmup: 1 }),
    measure("baseline: Monte Carlo 20k paths", () => monteCarloTouch(d, "long", model, window, { paths: 20_000 }), { calls: 10, warmup: 2 }),
    measure("eventTouch semi-analytic (96x32, default)", () => eventTouch(d, "long", model, window), { calls: 2000 }),
    measure("eventTouch semi-analytic (48x16)", () => eventTouch(d, "long", model, window, { intervals: 48, jumpIntervals: 16 }), { calls: 2000 }),
    measure("quietTouch closed form", () => quietTouch(d, "long", 0.7, 90), { calls: 20000 }),
    measure("computeLiqOdds (event + quiet)", () => computeLiqOdds(position, JOBS_TEST_EVENT), { calls: 2000 }),
    measure("distanceForOdds bisection", () => distanceForOdds(0.01, "long", model, window), { calls: 200 }),
  ];
  console.log("\n" + report(results));
  const engine = results.find((r) => r.name.startsWith("computeLiqOdds"))!;
  // Budget: a 50-position wallet across 3 events must price in well under 100 ms.
  expect(engine.p50Ms).toBeLessThan(1);
});
