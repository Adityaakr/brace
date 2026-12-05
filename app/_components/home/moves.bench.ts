/**
 * "How it moves your markets" (`pnpm bench`): the hero's join before (two
 * passes over the markets per event: one for the count and open interest,
 * one for the top four with a single 20x odds read) and after (one pass, the
 * top four with the engine's whole 5x/10x/20x/max ladder), cold and warm,
 * then the server render of the panel and its HTML weight. The leverage
 * toggle is radio inputs and CSS, so the client cost is zero bytes of JS.
 */
import { createElement as h } from "react";
import { gzipSync } from "node:zlib";
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { calendar, type CalendarRow } from "@/lib/calendar";
import { measure, report } from "@/lib/perf/bench";
import type { RawMarket } from "@/lib/phoenix/api";
import { buildMarketBoard, type MarketInfo } from "@/lib/phoenix";
import marketsJson from "@/lib/phoenix/__fixtures__/markets.json";
import statsJson from "@/lib/phoenix/__fixtures__/stats.json";
import { parseMarkets } from "@/lib/phoenix/markets";
import { parseMarketStatsList } from "@/lib/phoenix/stats";
import type { MarketRow } from "../../_lib/catalog";
import { clearRiskMemo, movedMarkets, oddsAt, riskThrough, typicalMove } from "../../_lib/eventrisk";
import { moveLines } from "../../_lib/home";
import { MovesPanel } from "./MovesPanel";

const NOW = Date.UTC(2026, 11, 5, 14);

/** The hero join before this change (app/_lib/home.ts at 57f7a17). */
function heroBefore(row: CalendarRow, markets: MarketRow[], info: Map<string, MarketInfo>) {
  const moved = movedMarkets(row, markets);
  const lines = movedMarkets(row, markets)
    .map((m) => ({ m, w: m.oiUsd * typicalMove(row, m.symbol, m.assetClass) }))
    .sort((a, b) => b.w - a.w)
    .slice(0, 4)
    .map(({ m }) => {
      const mi = info.get(m.symbol);
      const risk = mi ? riskThrough(row, mi) : null;
      const o = risk ? oddsAt(risk, Math.min(20, m.maxLeverage)) : null;
      return { symbol: m.symbol, move: typicalMove(row, m.symbol, m.assetClass), odds20: o ? Math.max(o.long, o.short) : 0 };
    })
    .filter((l) => l.move > 0);
  return { lines, marketsMoved: moved.length, oiMoved: moved.reduce((a, m) => a + m.oiUsd, 0) };
}

it("hero moves panel: join before and after, render and HTML weight", () => {
  const info = parseMarkets(marketsJson as unknown as RawMarket[]);
  const board = buildMarketBoard(info.values(), parseMarketStatsList(statsJson as never), NOW);
  const markets = board.map((b) => ({
    symbol: b.symbol,
    name: b.name,
    assetClass: b.assetClass,
    maxLeverage: b.maxLeverage,
    oiUsd: b.stats ? b.stats.openInterest * b.stats.markPrice : 0,
    mark: b.stats?.markPrice ?? null,
  })) as unknown as MarketRow[];
  const marks = new Map(markets.map((m) => [m.symbol, m.mark]));
  // The carousel: up to six high-impact rows, one per kind.
  const seen = new Set<string>();
  const heroes = calendar({ from: NOW, to: NOW + 21 * 86_400_000, markets: info.values() }).filter((r) => {
    if (r.impact !== "high") return false;
    const k = r.kind === "earnings" ? `e:${r.moves.symbols[0]}` : r.kind;
    if (seen.has(k) || seen.size >= 6) return false;
    seen.add(k);
    return true;
  });
  expect(heroes.length).toBeGreaterThan(0);

  const before = () => heroes.map((r) => heroBefore(r, markets, info));
  const after = () => heroes.map((r) => moveLines(r, markets, info, marks));
  const cold = (fn: () => unknown) => () => {
    clearRiskMemo();
    fn();
  };
  const lines = after();
  const panels = () => heroes.map((r, i) => renderToString(h(MovesPanel, { id: r.id, moves: lines[i]!.moves, marketsMoved: lines[i]!.moved, oiMoved: lines[i]!.oiUsd, href: `/e/${r.id}` })));
  const html = panels().join("");
  const bytes = Buffer.byteLength(html);
  const gz = gzipSync(html).length;

  const results = [
    measure(`hero join, ${heroes.length} events, before, cold memo`, cold(before), { calls: 20, warmup: 2 }),
    measure(`hero join, ${heroes.length} events, after, cold memo`, cold(after), { calls: 20, warmup: 2 }),
    measure(`hero join, ${heroes.length} events, before, warm`, before, { calls: 500 }),
    measure(`hero join, ${heroes.length} events, after, warm`, after, { calls: 500 }),
    measure(`MovesPanel render, ${heroes.length} slides (${(bytes / 1024).toFixed(1)} KB HTML, ${(gz / 1024).toFixed(1)} KB gzip)`, panels, { calls: 300 }),
  ];
  console.log(`\nHero moves panel, ${heroes.length} events, ${markets.length} markets\n${report(results)}`);
  // Same engine work: the ladder is the memoised riskThrough result the 20x read already paid for.
  expect(results[3]!.meanMs).toBeLessThan(results[2]!.meanMs * 1.5);
});
