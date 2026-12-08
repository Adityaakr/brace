/**
 * Cut the committed backtest into what the charts draw, offline:
 *
 *   pnpm backtest:charts   # reads docs/calibration/backtest-{quotes,windows}.csv and backtest.json,
 *                          # writes docs/calibration/proof.json (/proof) and moves.json (market and event pages)
 *
 * Run it after `pnpm backtest`; lib/backtest/proof.test.ts fails while either
 * file is out of step with the CSVs.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildMoves, buildProofData } from "@/lib/backtest/proof";
import { parseQuotes } from "@/lib/backtest/quotes";
import { parseWindows } from "@/lib/backtest/windows";

const DIR = join(fileURLToPath(new URL("..", import.meta.url)), "docs", "calibration");
const t0 = Date.now();
const bt = JSON.parse(readFileSync(join(DIR, "backtest.json"), "utf8")) as { asOf: string; dataThrough?: string; model: { version: string } };
const quotes = parseQuotes(readFileSync(join(DIR, "backtest-quotes.csv"), "utf8"));
const windows = parseWindows(readFileSync(join(DIR, "backtest-windows.csv"), "utf8"));
const proof = buildProofData(quotes, windows, { asOf: bt.asOf, dataThrough: bt.dataThrough ?? null, model: bt.model.version });
const moves = buildMoves(quotes, windows, bt.asOf);
for (const [name, data] of [
  ["proof.json", proof],
  ["moves.json", moves],
] as const) {
  const text = JSON.stringify(data) + "\n";
  writeFileSync(join(DIR, name), text);
  console.log(`${name}: ${(text.length / 1024).toFixed(0)} KB`);
}
console.log(`from ${quotes.length.toLocaleString("en-US")} quotes and ${windows.length.toLocaleString("en-US")} windows in ${Date.now() - t0} ms`);
