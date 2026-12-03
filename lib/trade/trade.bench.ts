import { expect, it } from "vitest";
import { measure, report } from "@/lib/perf/bench";
import { JOBS_TEST_EVENT, solLong20x } from "@/lib/odds/fixtures";
import type { Account } from "@/lib/types";
import { minSlippageToFill, walkBook } from "./book";
import { shieldTicket, timeoutTicket } from "./plays";
import { contextOf, toTicketSeed } from "./seed";

const position = solLong20x({ subaccountIndex: 1 });
const account: Account = {
  authority: "W",
  slot: 1,
  fetchedAt: 0,
  positions: [position],
  cross: { equity: 900, maintenanceMargin: 100, initialMargin: 200, riskTier: "safe" },
  totalEquity: 1_400,
  empty: false,
};
// A 40-level book a side, as the seed ships it.
const mid = position.markPrice;
const levels = (dir: 1 | -1) => Array.from({ length: 40 }, (_, i) => [mid * (1 + dir * 0.0002 * (i + 1)), 2 + i * 0.5] as [number, number]);
const book = { symbol: "SOL", bids: levels(-1), asks: levels(1), mid, asOf: 0 };
const seed = toTicketSeed({
  account,
  position,
  event: JOBS_TEST_EVENT,
  takerFee: 0.00035,
  book,
  builderFeeBps: 0,
  flightRouted: false,
  defaultSlippageBps: 50,
  maxSlippageBps: 300,
  solUsd: 150,
  demo: false,
});
const ctx = contextOf(seed);

it("Neutralize ticket benchmarks", () => {
  const results = [
    measure("timeoutTicket (one slider tick, live book)", () => timeoutTicket(ctx, { targetLeverage: 5 }), { calls: 2000 }),
    measure("shieldTicket", () => shieldTicket(ctx, { amount: 300 }), { calls: 2000 }),
    measure("walkBook 40 levels", () => walkBook(book, "sell", 30, 50), { calls: 20000 }),
    measure("minSlippageToFill", () => minSlippageToFill(book, "sell", 30), { calls: 2000 }),
  ];
  console.log("\n" + report(results));
  console.log(`seed payload: ${JSON.stringify(seed).length} bytes`);
  // Budget: a control change must reprice inside one 60 Hz frame with room to spare.
  expect(results[0].p50Ms).toBeLessThan(4);
});
