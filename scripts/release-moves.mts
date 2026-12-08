/**
 * Writes lib/hedge/release-moves.json: every market's past release windows
 * (and their quiet controls) from the backtest's window dataset, cut to the
 * low, high and close relative to the open. The Hedge page's event-risk chart
 * and hedge replay read it. Offline, about a second.
 *
 *   pnpm release-moves
 *
 * Rerun after `pnpm backtest` rewrites docs/calibration/backtest-windows.csv;
 * lib/hedge/moves.test.ts fails until you do.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { RELEASES } from "@/lib/backtest/releases";
import { parseWindows } from "@/lib/backtest/windows";
import { buildMoves, movesJson } from "@/lib/hedge/moves-build";

const root = fileURLToPath(new URL("../", import.meta.url));
const csv = readFileSync(`${root}docs/calibration/backtest-windows.csv`, "utf8");
const bt = JSON.parse(readFileSync(`${root}docs/calibration/backtest.json`, "utf8")) as { asOf: string; dataThrough: string; window: { minutes: number; releaseOffsetMinutes: number } };
const moves = buildMoves(parseWindows(csv), RELEASES, { asOf: bt.asOf, dataThrough: bt.dataThrough, window: bt.window });
const out = `${root}lib/hedge/release-moves.json`;
writeFileSync(out, movesJson(moves));
const n = Object.values(moves.markets).reduce((s, m) => s + m.event.length, 0);
console.log(`wrote ${out}: ${Object.keys(moves.markets).length} markets, ${n} release windows`);
