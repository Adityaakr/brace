/**
 * The backtest's window dataset (docs/calibration/backtest-windows.csv): one
 * row per release window and its quiet control, per market and price source,
 * with the realized path (open, low, high, close), its coverage, the release
 * minute's volatility spike, the vol input the model used, and the market's
 * realized vol over the 7 and 30 days before the window, and the live v2
 * estimator (lib/phoenix/vol.ts, 3-day half-life EWMA) on those hours, for
 * any vol source. Model-independent: any
 * version of the liq-odds model can be re-quoted and rescored against it with
 * no network (`pnpm backtest --windows`), and jump or tail fits can read the
 * window excursions directly. Pure CSV in and out.
 */
import { RELEASES, type Release } from "./releases";
import type { WindowPath } from "./replay";

export const WINDOW_COLUMNS = ["source", "release", "kind", "symbol", "window", "start", "offset_days", "open", "low", "high", "close", "coverage", "spike", "vol", "vol_source", "rv_7d", "rv_30d", "ewma_3d", "used", "why"] as const;

export interface WindowRecord<S extends string = string> {
  source: S;
  release: Release;
  symbol: string;
  /** The quiet control window (no release), not the release window. */
  quiet: boolean;
  /** Window start, epoch ms (T−30 min, minus the quiet offset). */
  start: number;
  /** Days before the release for a quiet window; 0 for the release window, −1 when none. */
  offsetDays: number;
  path: WindowPath | null;
  /** Annual vol the quote used: config for SOL and BTC, else realized 30-day before the window. */
  vol: number | null;
  volSource: "config" | "realized";
  /** Annualized realized vol from the hourly closes of the 7 and 30 days before the window, whatever vol the model used. */
  rv7: number | null;
  rv30: number | null;
  /** The live estimator (ewmaVol: 3-day half-life, 30-day lookback) on the same hourly closes. */
  ewma: number | null;
  jumpSd: number;
  /** Scored: data covered the window and the inputs existed. */
  used: boolean;
  /** Why the window was left out. */
  why?: string;
}

const num = (x: number | null | undefined, digits = 8) => (x === null || x === undefined || !Number.isFinite(x) ? "" : String(+x.toPrecision(digits)));

export function windowLine(r: WindowRecord): string {
  const p = r.path;
  return [
    r.source,
    r.release.id,
    r.release.kind,
    r.symbol,
    r.quiet ? "quiet" : "event",
    r.start ? new Date(r.start).toISOString() : "",
    r.offsetDays,
    num(p?.open),
    num(p?.low),
    num(p?.high),
    num(p?.close),
    num(p?.coverage, 4),
    num(p?.spike, 6),
    num(r.vol, 4),
    r.volSource,
    num(r.rv7, 4),
    num(r.rv30, 4),
    num(r.ewma, 4),
    r.used ? 1 : 0,
    (r.why ?? "").replace(/[,\n]/g, ";"),
  ].join(",");
}

export function windowsCsv(recs: readonly WindowRecord[]): string {
  return [WINDOW_COLUMNS.join(","), ...recs.map(windowLine)].join("\n") + "\n";
}

/** Window records from the CSV. Throws on a release id it does not know. */
export function parseWindows<S extends string = string>(csv: string, releases: readonly Release[] = RELEASES): WindowRecord<S>[] {
  const byId = new Map(releases.map((r) => [r.id, r]));
  const [head, ...lines] = csv.trim().split("\n");
  const cols = head!.split(",");
  const opt = (x: string) => (x === "" ? null : Number(x));
  return lines.map((line) => {
    const v = Object.fromEntries(line.split(",").map((x, i) => [cols[i]!, x])) as Record<(typeof WINDOW_COLUMNS)[number], string>;
    const release = byId.get(v.release);
    if (!release) throw new Error(`unknown release ${v.release}`);
    const path: WindowPath | null =
      v.open === "" ? null : { open: Number(v.open), low: Number(v.low), high: Number(v.high), close: Number(v.close), coverage: Number(v.coverage), spike: opt(v.spike), flat: 0 };
    return {
      source: v.source as S,
      release,
      symbol: v.symbol,
      quiet: v.window === "quiet",
      start: v.start ? Date.parse(v.start) : 0,
      offsetDays: Number(v.offset_days),
      path,
      vol: opt(v.vol),
      volSource: v.vol_source === "config" ? "config" : "realized",
      rv7: opt(v.rv_7d),
      rv30: opt(v.rv_30d),
      ewma: opt(v.ewma_3d),
      jumpSd: 0,
      used: v.used === "1",
      ...(v.why ? { why: v.why } : {}),
    };
  });
}
