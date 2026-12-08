/**
 * The backtest's scored quotes (docs/calibration/backtest-quotes.csv), one row
 * per position, window and price source, and the public URLs each window's
 * candles come from. The CSV holds every quote exactly as it was scored
 * (4 significant digits), so the scores in backtest.json can be recomputed
 * from it alone. Pure; nothing is fetched.
 */
import type { BacktestKind } from "./releases";

export const QUOTE_COLUMNS = ["source", "release", "kind", "symbol", "window", "leverage", "side", "distance", "p", "p_nojump", "hit", "vol", "jump_sd"] as const;

/** Reliability-diagram buckets: finer than the summary's, where liq odds live. */
export const RELIABILITY_EDGES = [0, 0.005, 0.01, 0.02, 0.04, 0.07, 0.1, 0.15, 0.2, 0.3, 0.5, 1] as const;

/** A quote as scored: 4 significant digits. */
export function roundP(p: number): number {
  return p > 0 ? +p.toPrecision(4) : 0;
}

/** Binance USDT pair for a Phoenix market (Phoenix's k-markets quote 1,000 tokens; returns are the same). */
export function BINANCE_PAIR(symbol: string): string {
  return /^k[A-Z]/.test(symbol) ? `${symbol.slice(1)}USDT` : `${symbol}USDT`;
}

/** Binance spot 1-minute klines for a window: the reference source's data, public, no key. */
export function binanceKlinesUrl(symbol: string, start: number, minutes: number): string {
  return `https://data-api.binance.vision/api/v3/klines?symbol=${BINANCE_PAIR(symbol)}&interval=1m&startTime=${start}&limit=${minutes}`;
}

/** Phoenix 15-minute mark candles for a window: public, no key. */
export function phoenixCandlesUrl(symbol: string, start: number, minutes: number): string {
  return `https://perp-api.phoenix.trade/v1/candles/${symbol}?timeframe=15m&startTime=${start}&endTime=${start + minutes * 60_000 - 1}&limit=${Math.ceil(minutes / 15)}`;
}

export interface QuoteRow {
  source: string;
  release: string;
  kind: BacktestKind;
  symbol: string;
  window: "event" | "quiet";
  leverage: number;
  side: "long" | "short";
  distance: number;
  p: number;
  pNoJump: number;
  hit: boolean;
  vol: number;
  jumpSd: number;
}

/** Rows of the quotes CSV. Throws if the header is not QUOTE_COLUMNS. */
export function parseQuotes(csv: string): QuoteRow[] {
  const lines = csv.trim().split("\n");
  if (lines[0] !== QUOTE_COLUMNS.join(",")) throw new Error(`unexpected quotes header: ${lines[0]}`);
  const out: QuoteRow[] = new Array(lines.length - 1);
  for (let i = 1; i < lines.length; i++) {
    const v = lines[i]!.split(",");
    out[i - 1] = {
      source: v[0]!,
      release: v[1]!,
      kind: v[2] as BacktestKind,
      symbol: v[3]!,
      window: v[4] as "event" | "quiet",
      leverage: Number(v[5]),
      side: v[6] as "long" | "short",
      distance: Number(v[7]),
      p: Number(v[8]),
      pNoJump: Number(v[9]),
      hit: v[10] === "1",
      vol: Number(v[11]),
      jumpSd: Number(v[12]),
    };
  }
  return out;
}
