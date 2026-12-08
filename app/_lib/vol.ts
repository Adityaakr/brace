/**
 * Live vol for pages and routes: the EWMA of Phoenix's 1-minute marks
 * (lib/phoenix/vol), shared across instances through the `use cache` store for
 * 30 minutes, so a busy terminal costs Phoenix two candle reads per market per
 * half hour. A failed read is not cached (it throws through `use cache`); the
 * caller then gets config vol, labelled "config".
 */
import { cacheLife, cacheTag } from "next/cache";
import { measureVol, volChoice, type VolChoice, type VolEstimate } from "@/lib/phoenix/vol";
import type { AssetClass } from "@/lib/types";

async function cachedVol(symbol: string): Promise<VolEstimate | null> {
  "use cache: remote";
  cacheLife({ stale: 300, revalidate: 1800, expire: 21_600 });
  cacheTag("vol", `vol:${symbol}`);
  return measureVol(symbol);
}

/** The vol the odds should use for `symbol`, waiting at most `budgetMs` for a cold estimate. */
export async function liveVolFor(symbol: string, assetClass?: AssetClass, budgetMs = 5_000): Promise<VolChoice> {
  const sym = symbol.toUpperCase();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), budgetMs);
  });
  try {
    const est = await Promise.race([cachedVol(sym).catch(() => null), late]);
    return volChoice(sym, assetClass, est);
  } finally {
    clearTimeout(timer);
  }
}
