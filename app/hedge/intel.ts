/**
 * Loads the cross-market read for the Hedge page (lib/hedge/intel.ts): 30
 * days of Phoenix 1-hour mark candles for the base market and Brace's main
 * perps, each market's series cached for 30 minutes (served stale for up to
 * 6 hours if Phoenix fails); the statistics are recomputed per request from
 * whatever series are in hand (a few milliseconds). Never rejects: the page
 * streams it after the calculator and names any market Phoenix did not
 * answer for.
 */
import { buildIntel, type Intel } from "@/lib/hedge/intel";
import type { PriceSeries } from "@/lib/hedge/stats";
import { memoByKey } from "@/lib/phoenix/cache";
import { getCandles } from "@/lib/phoenix/marketdata";

/** The markets the matrix always shows (when Phoenix lists them), plus the base. */
export const INTEL_MARKETS = ["SOL", "BTC", "ETH", "XRP", "HYPE", "BNB", "GOLD"] as const;
export const INTEL_DAYS = 30;
const HOURS = INTEL_DAYS * 24;
/** How long the page waits before showing "not ready" (the load keeps going for the next visitor). */
const BUDGET_MS = 9_000;

export type IntelResult = { ok: true; intel: Intel } | { ok: false; error: string };

/** The base first, then the main perps Phoenix lists, at most eight. */
export function intelMarkets(base: string, listed: ReadonlySet<string> | null): string[] {
  const b = base.toUpperCase();
  return [b, ...INTEL_MARKETS.filter((s) => s !== b && (!listed || listed.has(s)))].slice(0, 8);
}

/** One market's 30 days of final hourly mark closes; cached per market, so a market Phoenix refused is retried next time on its own. */
async function loadSeries(symbol: string): Promise<PriceSeries> {
  const bars = (await getCandles(symbol, { timeframe: "1h", limit: HOURS + 1 })).filter((b) => b.final && b.markC > 0);
  if (bars.length < 48) throw new Error(`Phoenix returned ${bars.length} hourly bars for ${symbol}.`);
  return { symbol, t: bars.map((b) => b.t), c: bars.map((b) => b.markC) };
}

const series = memoByKey<PriceSeries>(loadSeries, 30 * 60_000, 64, Date.now, { staleOnError: () => true, maxStaleMs: 6 * 3_600_000 });

/**
 * The cross-market read for `base`, or why there is none. Call after the
 * request time is known. At the budget it answers with the markets in hand
 * (the rest keep loading for the next visitor) and names the ones missing.
 */
export async function loadIntel(base: string, listed: ReadonlySet<string> | null): Promise<IntelResult> {
  const symbols = intelMarkets(base, listed);
  const got = new Map<string, PriceSeries | null>();
  const all = Promise.all(
    symbols.map((s) =>
      series.get(s).then(
        (x) => void got.set(s, x),
        () => void got.set(s, null),
      ),
    ),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, BUDGET_MS);
  });
  try {
    await Promise.race([all, late]);
  } finally {
    clearTimeout(timer);
  }
  const have = symbols.map((s) => got.get(s)).filter((x): x is PriceSeries => !!x);
  if (!have.some((x) => x.symbol === symbols[0])) {
    return { ok: false, error: got.has(symbols[0]!) ? `Phoenix did not answer for ${symbols[0]}'s hourly candles.` : "Phoenix is slow to answer for the hourly candles; reload in a minute." };
  }
  return { ok: true, intel: buildIntel(symbols[0]!, have, symbols.filter((s) => !got.get(s))) };
}
