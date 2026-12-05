import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { measure, report } from "@/lib/perf/bench";
import { shieldTicket, timeoutTicket } from "@/lib/trade/plays";
import { contextOf, type TicketSeed } from "@/lib/trade/seed";
import { actionSummary, compareRows, distanceMeter, keptFraction, recommend, timeline, verdict } from "./neutralize";

// The e2e seed: the cross SOL long, the Fed release and a 40-level live SOL book.
const { seed } = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/neutralize-seed.json"), "utf8")) as { seed: TicketSeed };
const ctx = contextOf(seed);
const MIN = 60_000;
const release = seed.event.releaseAt;
const windowEnd = release + (seed.model.windowMinutes - seed.model.releaseOffsetMinutes) * MIN;
const cut = { kind: "clock" as const, at: release - 5 * MIN };
const restore = { kind: "clock" as const, at: windowEnd };
const lev = seed.position.notional / seed.position.collateral;

/**
 * A timing change (cut or restore) reprices both plays and the view. A
 * leverage-slider tick reprices Timeout and the view only: Shield is memoized
 * on its own inputs (amount, cut, restore).
 */
function timingChange(target: number) {
  const t = timeoutTicket(ctx, { targetLeverage: target, cut, restore, slippageBps: 50 });
  const sh = shieldTicket(ctx, { amount: 0, shield: cut, unshield: restore });
  return [t, sh, viewOf(t, sh, target)];
}
function leverageTick(target: number) {
  const t = timeoutTicket(ctx, { targetLeverage: target, cut, restore, slippageBps: 50 });
  return [t, viewOf(t, pricedShield, target)];
}
function viewOf(t: ReturnType<typeof timeoutTicket>, sh: ReturnType<typeof shieldTicket>, target: number) {
  return [
    recommend(t, sh, seed.event.short),
    compareRows(t, seed.position.side, keptFraction(t, lev, target)),
    distanceMeter(t, seed.model),
    verdict(t, seed.event.short),
    timeline({ play: "timeout", release, windowEnd, first: cut, restore, manualRestore: false }),
    actionSummary({ play: "timeout", symbol: seed.position.symbol, ticket: t, target, first: cut, restore, manualRestore: false, shieldAmount: 0 }),
  ];
}

const priced = timeoutTicket(ctx, { targetLeverage: 3, cut, restore, slippageBps: 50 });
const pricedShield = shieldTicket(ctx, { amount: 0, shield: cut, unshield: restore });

it("Neutralize view benchmarks", () => {
  let x = 1;
  const results = [
    measure("before: leverage tick (timeoutTicket)", () => timeoutTicket(ctx, { targetLeverage: (x = (x % 5) + 1), cut, restore, slippageBps: 50 }), { calls: 2000 }),
    measure("view only (recommend, rows, meter, verdict, timeline, bar)", () => viewOf(priced, pricedShield, 3), { calls: 5000 }),
    measure("after: leverage tick (timeoutTicket + view)", () => leverageTick((x = (x % 5) + 1)), { calls: 2000 }),
    measure("after: timing change (timeout + shield + view)", () => timingChange((x = (x % 5) + 1)), { calls: 2000 }),
  ];
  console.log("\n" + report(results));
  // A slider tick must stay well inside one 60 Hz frame.
  expect(results[2]!.p50Ms).toBeLessThan(4);
  expect(results[3]!.p50Ms).toBeLessThan(4);
});
