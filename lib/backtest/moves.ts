/**
 * How far each market moved inside past release windows, per release type,
 * and how often that reached each leverage's liquidation level: the backtest
 * cut by `pnpm backtest:charts` (docs/calibration/moves.json, checked against
 * the CSVs by lib/backtest/proof.test.ts). Pure; nothing is fetched.
 */
import data from "@/docs/calibration/moves.json";
import type { MovesData, MoveStats } from "./proof";
import { ALL_KINDS, type BacktestKind } from "./releases";

export const MOVES = data as unknown as MovesData;

/** Calendar and slate kinds that are a backtested release type. */
const ALIAS: Record<string, BacktestKind> = { cpi: "cpi", jobs: "jobs", fomc: "fomc", "fomc-presser": "fomc", ppi: "ppi", pce: "pce", gdp: "gdp" };

export function backtestKindOf(kind: string): BacktestKind | null {
  return ALIAS[kind] ?? null;
}

export const KIND_NOUN: Record<BacktestKind, string> = { cpi: "CPI prints", jobs: "jobs reports", fomc: "Fed decisions", pce: "PCE releases", gdp: "GDP estimates", ppi: "PPI prints" };

/** One market's moves, its kinds in the headline order; null when the backtest never scored it. */
export function movesFor(symbol: string, d: MovesData = MOVES): { source: "reference" | "phoenix"; kinds: { kind: BacktestKind; stats: MoveStats }[] } | null {
  const m = d.markets[symbol];
  if (!m) return null;
  const kinds = ALL_KINDS.flatMap((kind) => (m.kinds[kind] ? [{ kind, stats: m.kinds[kind]! }] : []));
  return kinds.length ? { source: m.source, kinds } : null;
}
