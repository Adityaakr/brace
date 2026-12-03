import { expect, it } from "vitest";
import { measure, report } from "@/lib/perf/bench";
import { buildWalletView } from "@/app/_lib/adapt";
import { MACRO_EVENTS } from "@/lib/events";
import type { RawMarket, RawTraderState } from "./api";
import { parseMarkets } from "./markets";
import { parseTraderState } from "./trader";
import marketsJson from "./__fixtures__/markets.json";
import crossJson from "./__fixtures__/state-J7cQ.json";

const marketsText = JSON.stringify(marketsJson);
const crossText = JSON.stringify(crossJson);

it("phoenix parse + wallet view benchmarks", () => {
  const markets = parseMarkets(marketsJson as unknown as RawMarket[]);
  const account = parseTraderState(crossJson as unknown as RawTraderState, markets);
  const events = MACRO_EVENTS.slice(1);
  const results = [
    measure(`JSON.parse markets fixture (${(marketsText.length / 1024).toFixed(0)} KB, 18 markets)`, () => JSON.parse(marketsText), { calls: 500 }),
    measure("parseMarkets (18 markets)", () => parseMarkets(marketsJson as unknown as RawMarket[]), { calls: 2000 }),
    measure(`JSON.parse + parseTraderState (14-position cross, ${(crossText.length / 1024).toFixed(1)} KB)`, () =>
      parseTraderState(JSON.parse(crossText) as RawTraderState, markets),
    { calls: 2000 }),
    measure(`buildWalletView (14 positions x ${events.length} events, all odds)`, () => buildWalletView(account, events, { source: "phoenix" }), { calls: 200 }),
  ];
  console.log("\n" + report(results));
  expect(results[3]!.p50Ms).toBeLessThan(50);
});
