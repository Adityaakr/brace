/**
 * Events hub CPU (`pnpm bench`): the join behind /events on recorded Phoenix
 * markets and the real calendar rules, before (one lead market and its 20x
 * odds for near rows) and after (four markets with the full 5x/10x/20x/max
 * ladder for every row, the crowd read, forecast, history and week strip),
 * cold (every engine call misses the memo) and warm (a repeat view).
 */
import { expect, it } from "vitest";
import { calendar, type CalendarRow } from "@/lib/calendar";
import { crowdMock } from "@/lib/crowd/__fixtures__/mock";
import { measure, report } from "@/lib/perf/bench";
import type { RawMarket } from "@/lib/phoenix/api";
import { buildMarketBoard, eventRiskFor, type MarketInfo } from "@/lib/phoenix";
import marketsJson from "@/lib/phoenix/__fixtures__/markets.json";
import statsJson from "@/lib/phoenix/__fixtures__/stats.json";
import { parseMarkets } from "@/lib/phoenix/markets";
import { parseMarketStatsList } from "@/lib/phoenix/stats";
import type { MarketRow } from "./catalog";
import { meaning, weekStrip } from "./eventinsight";
import { clearRiskMemo, defForRow, movedMarkets, oddsAt, riskMemoSize, riskThrough, typicalMove } from "./eventrisk";
import { buildHub } from "./eventshub";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 5, 14);

/** The pre-redesign join (app/_lib/eventshub.ts at 1d20f1a), without the crowd and account reads. */
function hubBefore(rows: CalendarRow[], markets: MarketRow[], info: Map<string, MarketInfo>) {
  return rows.map((row) => {
    const moved = movedMarkets(row, markets);
    let lead: { symbol: string; move: number; odds20: number | null } | null = null;
    let best = 0;
    for (const m of moved) {
      const move = typicalMove(row, m.symbol, m.assetClass);
      const w = (m.oiUsd + 1) * move;
      if (move > 0 && w > best) {
        best = w;
        lead = { symbol: m.symbol, move, odds20: null };
      }
    }
    if (lead && row.at - NOW < 14 * DAY) {
      const m = moved.find((x) => x.symbol === lead!.symbol)!;
      const mi = info.get(m.symbol);
      if (mi) {
        const o = oddsAt(riskThrough(row, mi), Math.min(20, m.maxLeverage));
        lead.odds20 = Math.max(o.long, o.short);
      }
    }
    return { row, lead, marketsMoved: moved.length };
  });
}

it("events hub: join cost before and after, cold and warm", async () => {
  const info = parseMarkets(marketsJson as unknown as RawMarket[]);
  const stats = parseMarketStatsList(statsJson as never);
  const board = buildMarketBoard(info.values(), stats, NOW);
  const markets = board.map((b) => ({
    symbol: b.symbol,
    name: b.name,
    assetClass: b.assetClass,
    maxLeverage: b.maxLeverage,
    oiUsd: b.stats ? b.stats.openInterest * b.stats.markPrice : 0,
  })) as unknown as MarketRow[];
  const rows = calendar({ from: NOW - DAY, to: NOW + 60 * DAY, markets: info.values() });
  expect(rows.length).toBeGreaterThan(40);

  // Recorded crowd markets for the keys the calendar names, with a flat week of history.
  const mock = crowdMock();
  const { Crowd } = await import("@/lib/crowd");
  const crowd = new Crowd({ env: { KALSHI_PUBLIC_DISPLAY: "0" }, fetchImpl: mock.fetch, now: () => NOW, sleep: async () => {}, resolveEvent: () => null });
  const keys = [...new Set(rows.map((r) => r.crowdKey).filter((k): k is string => !!k))];
  const hist = Array.from({ length: 168 }, (_, i) => ({ t: NOW - (167 - i) * 3600_000, p: 0.5 + 0.1 * Math.sin(i / 12) }));
  const crowds = new Map(
    await Promise.all(
      keys.map(async (k) => {
        const [m] = await crowd.forKey(k).catch(() => []);
        return [k, m ? { m, history: hist } : null] as const;
      }),
    ),
  );
  const inputs = { rows, markets, info, crowds, venue: null, account: null };

  // Cold: the memo is dropped before every call, so every engine result is computed again.
  const cold =
    <T>(fn: () => T) =>
    () => {
      clearRiskMemo();
      return fn();
    };
  clearRiskMemo();
  hubBefore(rows, markets, info);
  const beforeCalls = riskMemoSize();
  clearRiskMemo();
  const hub = buildHub(NOW, inputs);
  const engineCalls = riskMemoSize();
  const lines = hub.rows.reduce((a, h) => a + h.perps.length, 0);
  const sample = hub.rows.find((h) => h.row.impact === "high" && h.perps.length)!;
  const fed = [...info.values()].find((m) => m.symbol === "SOL")!;

  const results = [
    measure(
      `before: lead + 20x odds, near rows (${rows.length} rows, ${beforeCalls} engine calls), cold`,
      cold(() => hubBefore(rows, markets, info)),
      { calls: 40, warmup: 5 },
    ),
    measure(`before: warm`, () => hubBefore(rows, markets, info), { calls: 200 }),
    measure(
      `after: buildHub, ${lines} market lines x ladder, every row (${engineCalls} engine calls), cold`,
      cold(() => buildHub(NOW, inputs)),
      { calls: 40, warmup: 5 },
    ),
    measure(`after: buildHub, warm`, () => buildHub(NOW, inputs), { calls: 200 }),
    measure("one engine call (eventRiskFor, SOL)", () => eventRiskFor({ ...fed, assetClass: fed.assetClass ?? "crypto" }, defForRow(sample.row)), { calls: 2000 }),
    measure("meaning() for one row", () => meaning({ crowd: sample.crowd, cons: sample.cons, hist: sample.hist, perps: sample.perps, lev: 20 }), { calls: 5000 }),
    measure("weekStrip(), 14 days", () => weekStrip(rows, NOW), { calls: 2000 }),
  ];
  console.log(`\nEvents hub, ${rows.length} rows, ${markets.length} markets\n${report(results)}`);
  expect(results.every((r) => Number.isFinite(r.p50Ms))).toBe(true);
});
