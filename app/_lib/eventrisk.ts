/**
 * Event risk for any calendar row, not only the five US prints the slate
 * models. A row becomes an EventDef the odds engine understands (its own
 * kind when the engine models it, else "other", whose jump is the generic
 * release jump), and every Phoenix market it moves gets isolated liq odds at
 * 5x, 10x, 20x and the market max (lib/phoenix eventRiskFor). Results are
 * memoised per (market, row), so a page view after the first costs nothing.
 */
import { classifySymbol, jumpSdFor } from "@/config/models";
import type { CalendarRow } from "@/lib/calendar";
import { eventRiskFor, type MarketInfo } from "@/lib/phoenix";
import type { AssetClass, EventDef, EventKind, MarketBoardRow } from "@/lib/types";

const MODELED: Partial<Record<CalendarRow["kind"], EventKind>> = { jobs: "jobs", cpi: "cpi", fomc: "fomc", pce: "pce", gdp: "gdp", earnings: "earnings" };

/** The engine kind for a calendar row. */
export function engineKind(row: CalendarRow): EventKind {
  return MODELED[row.kind] ?? "other";
}

/** The symbol an earnings, unlock or lockup row is about, if any. */
export function rowSymbol(row: CalendarRow): string | undefined {
  return row.kind === "earnings" || row.kind === "unlock" || row.kind === "lockup" || row.kind === "expiry" ? row.moves.symbols[0] : undefined;
}

/** A calendar row as the EventDef the odds engine takes. */
export function defForRow(row: CalendarRow): EventDef {
  return {
    id: row.eventId ?? row.id,
    kind: engineKind(row),
    title: row.title,
    short: row.short,
    releaseAt: row.at,
    sourceZone: "America/New_York",
    source: row.source,
    moves: row.moves.classes,
    ...(rowSymbol(row) ? { symbol: rowSymbol(row) } : {}),
    ...(row.note ? { note: row.note } : {}),
  };
}

/** Typical release-minute move (1σ jump) of `symbol` through this row. */
export function typicalMove(row: CalendarRow, symbol: string, assetClass: AssetClass): number {
  const kind = engineKind(row);
  const sym = rowSymbol(row);
  if (kind === "earnings") return sym === symbol ? jumpSdFor(symbol, "equities", "earnings", sym) : 0;
  if (sym && sym === symbol) return jumpSdFor(symbol, assetClass, "other");
  return jumpSdFor(symbol, assetClass, kind);
}

type Risk = NonNullable<MarketBoardRow["eventRisk"]>;
const memo = new Map<string, Risk>();

/**
 * Isolated liq odds through the row at 5x/10x/20x/max for one market.
 *
 * The engine's answer depends on the market (symbol, class, tiers,
 * maintenance) and the event's kind and own symbol, never on when it
 * happens or which row it is (the window is a fixed 90 minutes around any
 * release). So the memo keys on exactly those: the nine weekly claims rows,
 * every EIA Wednesday, every auction and every unmodeled central bank share
 * one engine call per market instead of one each (~2.9 ms apiece).
 */
export function riskThrough(row: CalendarRow, m: MarketInfo): Risk {
  const tiers = m.tiers.map((t) => `${t.maxLeverage}:${t.initialMarginRate}`).join(",");
  const key = `${m.symbol}|${m.assetClass ?? ""}|${engineKind(row)}|${rowSymbol(row) ?? ""}|${tiers}|${m.maintenanceFactor}`;
  let v = memo.get(key);
  if (!v) {
    if (memo.size > 4000) memo.clear();
    v = eventRiskFor({ ...m, assetClass: m.assetClass ?? classifySymbol(m.symbol) }, defForRow(row));
    memo.set(key, v);
  }
  const id = row.eventId ?? row.id;
  return v.eventId === id ? v : { ...v, eventId: id };
}

/** Odds for a position of `leverage` (closest computed leverage not above it), worst side. */
export function oddsAt(risk: Risk, leverage: number): { long: number; short: number; leverage: number } {
  const pick = [...risk.odds].filter((o) => o.leverage <= leverage).at(-1) ?? risk.odds[0]!;
  return pick;
}

/** Markets this row moves, by open interest (largest first). */
export function movedMarkets<T extends { symbol: string; assetClass: AssetClass; oiUsd: number }>(row: CalendarRow, rows: T[]): T[] {
  return rows.filter((r) => row.moves.symbols.includes(r.symbol) || row.moves.classes.includes(r.assetClass)).sort((a, b) => b.oiUsd - a.oiUsd);
}

/** Drop every memoised engine result (benchmarks measure the cold path with it). */
export function clearRiskMemo(): void {
  memo.clear();
}

/** How many distinct engine results are memoised (benchmarks and tests). */
export function riskMemoSize(): number {
  return memo.size;
}
