/**
 * Production wiring for the calibration loop: real Phoenix, Solana RPC,
 * Kalshi and storage behind the injectable interfaces the loop is tested
 * with.
 */
import { computeLiqOdds } from "@/lib/odds";
import type { EventDef } from "@/lib/types";

import { discoverActiveAuthorities } from "./discovery";
import type { IoStats } from "./io";
import { marketOddsForRelease } from "./kalshi";
import { fetchAccountLite, fetchMarks } from "./phoenix-lite";
import { fetchCandles } from "./realized";
import { getStore, type Store } from "./store";
import type { TickDeps } from "./tick";

const ET = "America/New_York";
const BLS_JOBS = { name: "BLS", url: "https://www.bls.gov/schedule/news_release/empsit.htm" };
const BLS_CPI = { name: "BLS", url: "https://www.bls.gov/schedule/news_release/cpi.htm" };
const FED = { name: "Federal Reserve", url: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm" };

/**
 * Releases the loop snapshots and settles. Ids match the slate's slugs so a
 * receipt lives at /r/<id>. lib/events owns the slate shown to users; this
 * list is the loop's own copy so the cron never depends on UI code.
 */
export const RECEIPT_EVENTS: EventDef[] = [
  {
    id: "jobs-2026-12-04",
    kind: "jobs",
    title: "US jobs report (November)",
    short: "Jobs",
    releaseAt: Date.UTC(2026, 11, 4, 13, 30),
    sourceZone: ET,
    source: BLS_JOBS,
    moves: ["crypto", "equities", "fx", "commodities"],
  },
  {
    id: "fed-2026-12-09",
    kind: "fomc",
    title: "Fed decision",
    short: "Fed",
    releaseAt: Date.UTC(2026, 11, 9, 19, 0),
    sourceZone: ET,
    source: FED,
    moves: ["crypto", "equities", "fx", "commodities"],
  },
  {
    id: "cpi-2026-12-10",
    kind: "cpi",
    title: "US CPI (November)",
    short: "CPI",
    releaseAt: Date.UTC(2026, 11, 10, 13, 30),
    sourceZone: ET,
    source: BLS_CPI,
    moves: ["crypto", "equities", "fx", "commodities"],
  },
];

export function receiptEvent(id: string): EventDef | undefined {
  return RECEIPT_EVENTS.find((e) => e.id === id);
}

/**
 * Build the loop's dependencies. Mark prices are read once per run and
 * shared by every wallet fetch (one call instead of one per wallet).
 */
export function productionDeps(overrides: Partial<TickDeps> & { store?: Store } = {}): TickDeps {
  let marks: Promise<Map<string, number>> | null = null;
  const marksOnce = (stats: IoStats) => (marks ??= fetchMarks({ stats }));
  return {
    store: overrides.store ?? getStore(),
    now: () => Date.now(),
    events: () => RECEIPT_EVENTS,
    discover: (stats) => discoverActiveAuthorities({ stats }),
    fetchAccount: async (authority, stats) => fetchAccountLite(authority, await marksOnce(stats), { stats }),
    quote: (position, _account, event) => computeLiqOdds(position, event),
    marketOdds: (event, stats) => marketOddsForRelease(event.kind, event.releaseAt, { stats }),
    fetchCandles: (symbol, from, to, stats) => fetchCandles(symbol, from, to, { stats }),
    concurrency: 8,
    ...overrides,
  };
}
