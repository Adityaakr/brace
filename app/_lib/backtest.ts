/**
 * The pre-launch track record: how often Phoenix's own 1-minute mark touched a
 * given distance inside 2026's jobs, CPI and Fed windows, against quiet
 * windows a week earlier (scripts/calibrate-jumps.mjs, committed output in
 * docs/calibration). Shown until live receipts accumulate, labelled as a
 * backtest. Pure reshaping of a static file.
 */
import data from "@/docs/calibration/touches-SOL-BTC-ETH-2026-12-03.json";

export const BACKTEST_KINDS = ["jobs", "cpi", "fomc"] as const;
export type BacktestKind = (typeof BACKTEST_KINDS)[number];
export const BACKTEST_KIND_LABEL: Record<BacktestKind, string> = { jobs: "Jobs", cpi: "CPI", fomc: "Fed" };

export interface Rate {
  hit: number;
  n: number;
}

export interface BacktestRow {
  symbol: string;
  kind: BacktestKind;
  releases: number;
  /** Largest move from the window's opening mark, across releases. */
  largestMove: number;
  /** By distance label ("2.00%", "3.06%"): release windows vs quiet windows touched. */
  touched: Record<string, { event: Rate; quiet: Rate }>;
}

function rate(s: string): Rate {
  const [hit, n] = s.split("/").map(Number);
  return { hit: hit ?? 0, n: n ?? 0 };
}

type Raw = { events: number; largestEventMove: number; touched: Record<string, { event: string; quiet: string }> };

export const BACKTEST = {
  asOf: data.asOf,
  since: data.since,
  releases: data.events.length,
  rows: Object.entries(data.bySymbol as Record<string, Record<string, Raw>>).flatMap(([symbol, kinds]) =>
    BACKTEST_KINDS.filter((k) => kinds[k]).map((kind) => {
      const k = kinds[kind]!;
      return {
        symbol,
        kind,
        releases: k.events,
        largestMove: k.largestEventMove,
        touched: Object.fromEntries(Object.entries(k.touched).map(([d, v]) => [d, { event: rate(v.event), quiet: rate(v.quiet) }])),
      } satisfies BacktestRow;
    }),
  ),
};

/** Sum a distance's touches over rows: release windows and quiet windows. */
export function pooled(rows: BacktestRow[], distance: string): { event: Rate; quiet: Rate } {
  const out = { event: { hit: 0, n: 0 }, quiet: { hit: 0, n: 0 } };
  for (const r of rows) {
    const t = r.touched[distance];
    if (!t) continue;
    out.event.hit += t.event.hit;
    out.event.n += t.event.n;
    out.quiet.hit += t.quiet.hit;
    out.quiet.n += t.quiet.n;
  }
  return out;
}
