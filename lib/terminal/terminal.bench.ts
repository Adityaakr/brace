/**
 * `pnpm bench`: the terminal's per-frame and per-keystroke work. Budget: all
 * of it well inside one 16 ms frame on a laptop, with room for React.
 */
import { expect, it } from "vitest";
import { measure, report } from "@/lib/perf/bench";
import { shapeBook } from "./book";
import { parsePrints, mergeTape } from "./market";
import { previewTicket } from "./ticket";
import type { MarketSpec } from "./account";

// A Phoenix SOL book frame: 60 levels a side around 67.
const levels = (side: 1 | -1) => Array.from({ length: 60 }, (_, i) => [Number((67 + side * (0.01 + i * 0.013)).toFixed(2)), 1 + ((i * 37) % 900)] as [number, number]);
const book = { bids: levels(-1), asks: levels(1) };
const fills = Array.from({ length: 5 }, (_, i) => ({ baseQty: String(i % 2 ? -1.5 : 2), price: "67.1", timestamp: new Date(1_796_000_000_000 + i).toISOString(), transactionSignature: `s${i}` }));
let tape = parsePrints(fills);
const spec: MarketSpec = {
  symbol: "SOL",
  baseLotsDecimals: 2,
  tickSize: 100,
  tiers: [{ maxLeverage: 25, maxSizeBase: 321_646, initialMarginRate: 0.04 }],
  maintenanceFactor: 0.5,
  takerFee: 0.00035,
  makerFee: 0.00005,
  maxLeverage: 25,
  isolatedOnly: false,
};

it("terminal hot paths", () => {
  const results = [
    measure("shapeBook: 2x60 levels into 2x13 rows (per book frame)", () => shapeBook(book, 0.05, 13), { calls: 20_000 }),
    measure("fills frame: parse + merge into a 60-print tape", () => {
      tape = mergeTape(tape, parsePrints(fills));
    }, { calls: 20_000 }),
    measure("ticket preview, cross merged with an open position (per keystroke)", () =>
      previewTicket(
        { side: "long", mode: "cross", leverage: 10, orderType: "market", price: null, mark: 67.1, size: 12.34 },
        spec,
        { equity: 5000, available: 3000, maintenanceMargin: 120, existing: { side: "long", size: 20, maintenanceRate: 0.02 } },
        "SOL",
      ), { calls: 20_000 }),
  ];
  console.log("\n" + report(results));
  for (const r of results) expect(r.p50Ms).toBeLessThan(0.5);
});
