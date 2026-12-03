/**
 * The receipts loop parses Phoenix with its own light parser
 * (lib/receipts/phoenix-lite). Receipts must score the same liquidation
 * distances users saw on the wallet page, so both parsers must agree.
 */
import { describe, expect, it } from "vitest";
import { liqDistance, marginStateOf } from "@/lib/odds";
import { normaliseTraderState } from "@/lib/receipts/phoenix-lite";
import markets from "./__fixtures__/markets.json";
import fz from "./__fixtures__/state-FZws.json";
import r9 from "./__fixtures__/state-9Rru.json";
import j7 from "./__fixtures__/state-J7cQ.json";
import { parseMarkets } from "./markets";
import { parseTraderState } from "./trader";

describe("lib/phoenix and receipts' phoenix-lite agree", () => {
  const m = parseMarkets(markets as never);
  for (const [name, raw] of [["J7cQ (cross, 14)", j7], ["FZws (isolated)", fz], ["9Rru", r9]] as const) {
    it(name, () => {
      const core = parseTraderState(raw as never, m, { fetchedAt: 0 });
      const lite = normaliseTraderState(raw as never, new Map(core.positions.map((p) => [p.symbol, p.markPrice])), 0);
      expect(lite.positions.length).toBe(core.positions.length);
      for (const p of core.positions) {
        const q = lite.positions.find((x) => x.symbol === p.symbol && x.subaccountIndex === p.subaccountIndex);
        expect(q, p.symbol).toBeDefined();
        expect(q!.side).toBe(p.side);
        expect(q!.marginMode).toBe(p.marginMode);
        expect(liqDistance(marginStateOf(q!))).toBeCloseTo(liqDistance(marginStateOf(p)), 6);
      }
    });
  }
});
