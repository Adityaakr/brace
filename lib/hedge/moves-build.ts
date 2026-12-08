/**
 * Builds lib/hedge/release-moves.json from the backtest's window dataset. Used
 * by `pnpm release-moves` (scripts/release-moves.mts) to write it and by
 * moves.test.ts to check the committed copy still matches the CSV. Pure.
 */
import type { Release } from "@/lib/backtest/releases";
import type { WindowRecord } from "@/lib/backtest/windows";
import { packWindow, type MoveSource, type PackedMoves, type PackedWindow } from "./moves";

const SOURCES: MoveSource[] = ["reference", "phoenix"];

export function buildMoves(
  records: readonly WindowRecord[],
  releases: readonly Release[],
  meta: { asOf: string; dataThrough: string; window: { minutes: number; releaseOffsetMinutes: number } },
): PackedMoves {
  const index = new Map(releases.map((r, i) => [r.id, i]));
  // Per source and market: the scored windows, release and quiet.
  const by = new Map<string, { event: PackedWindow[]; quiet: PackedWindow[] }>();
  for (const r of records) {
    if (!r.used || !r.path || !SOURCES.includes(r.source as MoveSource)) continue;
    const ri = index.get(r.release.id);
    if (ri === undefined) continue;
    const w = packWindow(ri, r.path);
    if (!w) continue;
    const key = `${r.source}|${r.symbol}`;
    let e = by.get(key);
    if (!e) by.set(key, (e = { event: [], quiet: [] }));
    (r.quiet ? e.quiet : e.event).push(w);
  }
  const symbols = [...new Set([...by.keys()].map((k) => k.split("|")[1]!))].sort();
  const markets: PackedMoves["markets"] = {};
  for (const sym of symbols) {
    // Binance spot when the market has a pair (the longer history), else Phoenix's mark: the same rule as
    // docs/calibration/moves.json (lib/backtest/proof.ts), so a market's past releases match across pages.
    const best = SOURCES.map((source) => ({ source, rows: by.get(`${source}|${sym}`) })).find((x) => x.rows && x.rows.event.length > 0);
    if (!best) continue;
    const order = (a: PackedWindow, b: PackedWindow) => a[0] - b[0];
    markets[sym] = { source: best.source, event: [...best.rows!.event].sort(order), quiet: [...best.rows!.quiet].sort(order) };
  }
  return {
    asOf: meta.asOf,
    dataThrough: meta.dataThrough,
    generatedBy: "scripts/release-moves.mts (pnpm release-moves) from docs/calibration/backtest-windows.csv",
    window: meta.window,
    releases: releases.map((r) => [r.id, r.kind, r.at]),
    markets,
  };
}

/** JSON with one window per line: diffable, and about a third of pretty-printed size. */
export function movesJson(m: PackedMoves): string {
  const lines: string[] = ["{"];
  lines.push(`  "asOf": ${JSON.stringify(m.asOf)},`);
  lines.push(`  "dataThrough": ${JSON.stringify(m.dataThrough)},`);
  lines.push(`  "generatedBy": ${JSON.stringify(m.generatedBy)},`);
  lines.push(`  "window": ${JSON.stringify(m.window)},`);
  lines.push(`  "releases": [`);
  lines.push(m.releases.map((r) => `    ${JSON.stringify(r)}`).join(",\n"));
  lines.push(`  ],`);
  lines.push(`  "markets": {`);
  const syms = Object.keys(m.markets);
  syms.forEach((s, i) => {
    const x = m.markets[s]!;
    lines.push(`    ${JSON.stringify(s)}: {"source": ${JSON.stringify(x.source)},`);
    lines.push(`      "event": [${x.event.map((w) => JSON.stringify(w)).join(",")}],`);
    lines.push(`      "quiet": [${x.quiet.map((w) => JSON.stringify(w)).join(",")}]}${i < syms.length - 1 ? "," : ""}`);
  });
  lines.push(`  }`);
  lines.push("}");
  return lines.join("\n") + "\n";
}
