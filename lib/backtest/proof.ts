/**
 * The backtest, cut for charts: what /proof draws (per-release touched against
 * expected, BTC/ETH/SOL at every release, market × release-type cells, the
 * worst misses) and what market and event pages draw (how far each market
 * moved inside past release windows, and how often that reached a
 * liquidation level). Built only from the committed backtest files
 * (docs/calibration/backtest-quotes.csv and backtest-windows.csv) by
 * `pnpm backtest:charts`, written to docs/calibration/proof.json and
 * moves.json; lib/backtest/proof.test.ts rebuilds both from the CSVs and
 * checks them. Pure: nothing is fetched or invented.
 */
import { binanceKlinesUrl, phoenixCandlesUrl, type QuoteRow } from "./quotes";
import { ALL_KINDS, CORE_KINDS, type BacktestKind } from "./releases";
import { summarize } from "./replay";
import type { WindowRecord } from "./windows";

/** The source /proof charts: Binance spot, the longer history. Phoenix's mark is scored apart and never pooled with it. */
export const CHART_SOURCES = ["reference", "phoenix"] as const;
export type ChartSource = (typeof CHART_SOURCES)[number];
/** The markets drawn release by release on /proof. */
export const PROOF_MARKETS = ["BTC", "ETH", "SOL"] as const;
/** The leverage whose quotes /proof marks on each release. */
export const PROOF_LEVERAGE = 20;
/** Window move bins (fraction of the open), for the move histograms; the last bin is open-ended. */
export const MOVE_EDGES = [0, 0.0025, 0.005, 0.0075, 0.01, 0.015, 0.02, 0.03, 0.04, 0.05, 0.075, 0.1] as const;
/** Leverage levels whose touches each move histogram counts. */
export const MOVE_LEVERAGES = [5, 10, 20, 50] as const;
const WINDOW_MINUTES = 90;
const ROUND = 8;

export type Tier = "core" | "second";
export const tierOf = (k: BacktestKind): Tier => ((CORE_KINDS as readonly string[]).includes(k) ? "core" : "second");

const r = (x: number, d = ROUND) => +x.toPrecision(d);

/** One release on one source: every quote in its release windows, summed. */
export interface ProofRelease {
  id: string;
  kind: BacktestKind;
  at: string;
  /** Markets with a scored window. */
  markets: number;
  n: number;
  hits: number;
  /** Sum of the quotes: the touches the model expected. */
  expected: number;
  /** Sum of squared errors (Brier × n). */
  sse: number;
}

export interface QuoteMark {
  p: number;
  hit: boolean;
}

/** One market's release window: its path and the 20x quotes. */
export interface ProofWindow {
  release: string;
  kind: BacktestKind;
  at: string;
  open: number;
  low: number;
  high: number;
  close: number;
  long: QuoteMark | null;
  short: QuoteMark | null;
}

/** Distance from the open to a ladder level's liquidation price, per side. */
export interface LadderLevel {
  leverage: number;
  long: number;
  short: number;
}

export interface Cell {
  n: number;
  hits: number;
  expected: number;
  releases: number;
  /** 95% interval of touched ÷ expected, resampling whole releases; null with one release or none expected. */
  ratioCi: [number, number] | null;
}

/** A release window the model got most wrong, either way. */
export interface Miss {
  release: string;
  kind: BacktestKind;
  at: string;
  symbol: string;
  /** Largest drop and rise from the open inside the window (fractions). */
  down: number;
  up: number;
  /** Ladder levels quoted in the window (both sides). */
  levels: number;
  touched: number;
  expected: number;
  /** The touched level with the lowest quote: the biggest surprise. Null when nothing was touched. */
  surprise: { leverage: number; side: "long" | "short"; p: number } | null;
  /** The level quoted highest: what the model feared most. */
  feared: { leverage: number; side: "long" | "short"; p: number; hit: boolean };
  /** Public candles the window was scored on. */
  data: string;
}

export interface ProofData {
  v: 1;
  /** backtest.json's asOf: the run these were cut from. */
  asOf: string;
  dataThrough: string | null;
  model: string;
  releases: Record<ChartSource, ProofRelease[]>;
  windows: Record<string, ProofWindow[]>;
  ladder: Record<string, LadderLevel[]>;
  /** Market × release type, Binance spot, every kind. Rows by quotes, most first. */
  matrix: { symbols: string[]; cells: Record<string, Partial<Record<BacktestKind, Cell>>> };
  misses: { under: Miss[]; over: Miss[] };
}

/** How far one market moved inside its release windows of one kind. */
export interface MoveStats {
  windows: number;
  from: string;
  to: string;
  /** Windows per MOVE_EDGES bin: largest drop from the open, largest rise. */
  down: number[];
  up: number[];
  /** Median and largest of the bigger of the two per window. */
  median: number;
  max: number;
  /** Touches of each MOVE_LEVERAGES level, out of the windows quoted at it, per side. */
  levels: { leverage: number; long: { distance: number; n: number; hits: number; p: number }; short: { distance: number; n: number; hits: number; p: number } }[];
  /** Same clock on a quiet weekday: median of the bigger move, for scale. */
  quietMedian: number | null;
}

export interface MovesData {
  v: 1;
  asOf: string;
  edges: readonly number[];
  /** Per market: its source (Binance spot when it has a pair, else Phoenix's mark) and per-kind stats. */
  markets: Record<string, { source: ChartSource; kinds: Partial<Record<BacktestKind, MoveStats>> }>;
}

const iso = (ms: number) => new Date(ms).toISOString();
const moveDown = (w: { open: number; low: number }) => Math.max(0, (w.open - w.low) / w.open);
const moveUp = (w: { open: number; high: number }) => Math.max(0, (w.high - w.open) / w.open);

/** Index of the MOVE_EDGES bin a move falls in; the last bin holds everything from 10% up. */
export function binOf(x: number, edges: readonly number[] = MOVE_EDGES): number {
  for (let i = edges.length - 1; i >= 0; i--) if (x >= edges[i]!) return i;
  return 0;
}

export function median(xs: readonly number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function releasesOf(quotes: readonly QuoteRow[], at: Map<string, number>): ProofRelease[] {
  const by = new Map<string, ProofRelease & { syms: Set<string> }>();
  for (const q of quotes) {
    let x = by.get(q.release);
    if (!x) {
      x = { id: q.release, kind: q.kind, at: iso(at.get(q.release)!), markets: 0, n: 0, hits: 0, expected: 0, sse: 0, syms: new Set() };
      by.set(q.release, x);
    }
    x.syms.add(q.symbol);
    x.n++;
    if (q.hit) x.hits++;
    x.expected += q.p;
    x.sse += (q.p - (q.hit ? 1 : 0)) ** 2;
  }
  return [...by.values()]
    .map(({ syms, ...x }) => ({ ...x, markets: syms.size, expected: r(x.expected), sse: r(x.sse) }))
    .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}

const key = (release: string, symbol: string) => `${release}|${symbol}`;

/** /proof's data, from the quotes and windows as scored. */
export function buildProofData(quotes: readonly QuoteRow[], windows: readonly WindowRecord[], meta: { asOf: string; dataThrough: string | null; model: string }, opts: { reps?: number } = {}): ProofData {
  const at = new Map(windows.map((w) => [w.release.id, w.release.at]));
  const ev = quotes.filter((q) => q.window === "event");
  const releases = Object.fromEntries(CHART_SOURCES.map((src) => [src, releasesOf(ev.filter((q) => q.source === src), at)])) as Record<ChartSource, ProofRelease[]>;

  const ref = ev.filter((q) => q.source === "reference");
  const refWin = windows.filter((w) => w.source === "reference" && !w.quiet && w.used && w.path);

  // BTC, ETH and SOL at every release, with the 20x quotes.
  const q20 = new Map<string, { long?: QuoteMark; short?: QuoteMark }>();
  for (const q of ref) {
    if (q.leverage !== PROOF_LEVERAGE || !(PROOF_MARKETS as readonly string[]).includes(q.symbol)) continue;
    const k = key(q.release, q.symbol);
    q20.set(k, { ...q20.get(k), [q.side]: { p: q.p, hit: q.hit } });
  }
  const winBy: Record<string, ProofWindow[]> = {};
  for (const sym of PROOF_MARKETS) {
    winBy[sym] = refWin
      .filter((w) => w.symbol === sym)
      .sort((a, b) => a.release.at - b.release.at)
      .map((w) => {
        const m = q20.get(key(w.release.id, sym));
        return { release: w.release.id, kind: w.release.kind, at: iso(w.release.at), open: w.path!.open, low: w.path!.low, high: w.path!.high, close: w.path!.close, long: m?.long ?? null, short: m?.short ?? null };
      });
  }

  const ladder: Record<string, LadderLevel[]> = {};
  for (const sym of PROOF_MARKETS) ladder[sym] = ladderOf(ref.filter((q) => q.symbol === sym));

  // Market × kind.
  const cellQuotes = new Map<string, QuoteRow[]>();
  for (const q of ref) {
    const k = `${q.symbol}|${q.kind}`;
    let xs = cellQuotes.get(k);
    if (!xs) cellQuotes.set(k, (xs = []));
    xs.push(q);
  }
  const perSymbol = new Map<string, number>();
  for (const q of ref) perSymbol.set(q.symbol, (perSymbol.get(q.symbol) ?? 0) + 1);
  const symbols = [...perSymbol.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([s]) => s);
  const cells: ProofData["matrix"]["cells"] = {};
  for (const sym of symbols) {
    cells[sym] = {};
    for (const kind of ALL_KINDS) {
      const xs = cellQuotes.get(`${sym}|${kind}`);
      if (!xs?.length) continue;
      const s = summarize(
        xs.map((q) => ({ p: q.p, hit: q.hit, cluster: q.release })),
        { reps: opts.reps ?? 1000, seed: 20261208 },
      );
      cells[sym][kind] = { n: xs.length, hits: s.hits, expected: r(s.expectedHits), releases: new Set(xs.map((q) => q.release)).size, ratioCi: s.ratioCi ? [r(s.ratioCi[0], 4), r(s.ratioCi[1], 4)] : null };
    }
  }

  return { v: 1, asOf: meta.asOf, dataThrough: meta.dataThrough, model: meta.model, releases, windows: winBy, ladder, matrix: { symbols, cells }, misses: missesOf(ref, refWin) };
}

/** The ladder's liquidation distances for one market, from its quotes (they do not change between releases). */
export function ladderOf(quotes: readonly QuoteRow[]): LadderLevel[] {
  const by = new Map<number, { long?: number; short?: number }>();
  for (const q of quotes) {
    const x = by.get(q.leverage) ?? {};
    if (x[q.side] === undefined) x[q.side] = q.distance;
    by.set(q.leverage, x);
  }
  return [...by.entries()]
    .filter(([, x]) => x.long !== undefined && x.short !== undefined)
    .sort((a, b) => a[0] - b[0])
    .map(([leverage, x]) => ({ leverage, long: x.long!, short: x.short! }));
}

/** The six windows touched most beyond their quotes, and the six with the most expected touches that saw none. */
export function missesOf(quotes: readonly QuoteRow[], windows: readonly WindowRecord[], top = 6): ProofData["misses"] {
  const path = new Map(windows.map((w) => [key(w.release.id, w.symbol), w]));
  const by = new Map<string, QuoteRow[]>();
  for (const q of quotes) {
    const k = key(q.release, q.symbol);
    let xs = by.get(k);
    if (!xs) by.set(k, (xs = []));
    xs.push(q);
  }
  const all: Miss[] = [];
  for (const [k, xs] of by) {
    const w = path.get(k);
    if (!w?.path) continue;
    const touched = xs.filter((q) => q.hit);
    const expected = xs.reduce((a, q) => a + q.p, 0);
    const low = touched.reduce<QuoteRow | null>((m, q) => (!m || q.p < m.p || (q.p === m.p && q.leverage < m.leverage) ? q : m), null);
    const high = xs.reduce((m, q) => (q.p > m.p || (q.p === m.p && q.leverage > m.leverage) ? q : m));
    all.push({
      release: w.release.id,
      kind: w.release.kind,
      at: iso(w.release.at),
      symbol: w.symbol,
      down: r(moveDown(w.path), 5),
      up: r(moveUp(w.path), 5),
      levels: xs.length,
      touched: touched.length,
      expected: r(expected, 6),
      surprise: low ? { leverage: low.leverage, side: low.side, p: low.p } : null,
      feared: { leverage: high.leverage, side: high.side, p: high.p, hit: high.hit },
      data: binanceKlinesUrl(w.symbol, w.start, WINDOW_MINUTES),
    });
  }
  const tie = (a: Miss, b: Miss) => a.at.localeCompare(b.at) || a.symbol.localeCompare(b.symbol);
  const under = [...all].sort((a, b) => b.touched - b.expected - (a.touched - a.expected) || tie(a, b)).slice(0, top);
  const over = all
    .filter((m) => m.touched === 0)
    .sort((a, b) => b.expected - a.expected || tie(a, b))
    .slice(0, top);
  return { under, over };
}

/** How far each market moved inside past release windows, per kind, and how often that reached each level. */
export function buildMoves(quotes: readonly QuoteRow[], windows: readonly WindowRecord[], asOf: string): MovesData {
  const used = windows.filter((w) => w.used && w.path);
  const refSyms = new Set(used.filter((w) => w.source === "reference").map((w) => w.symbol));
  const srcOf = (sym: string): ChartSource => (refSyms.has(sym) ? "reference" : "phoenix");
  const syms = [...new Set(used.map((w) => w.symbol))].sort();
  // Touches per symbol, kind, leverage, side on its source's release windows.
  const tally = new Map<string, { n: number; hits: number; p: number; distance: number }>();
  for (const q of quotes) {
    if (q.window !== "event" || q.source !== srcOf(q.symbol) || !(MOVE_LEVERAGES as readonly number[]).includes(q.leverage)) continue;
    const k = `${q.symbol}|${q.kind}|${q.leverage}|${q.side}`;
    const t = tally.get(k) ?? { n: 0, hits: 0, p: 0, distance: q.distance };
    t.n++;
    if (q.hit) t.hits++;
    t.p += q.p;
    tally.set(k, t);
  }
  const markets: MovesData["markets"] = {};
  for (const sym of syms) {
    const source = srcOf(sym);
    const mine = used.filter((w) => w.symbol === sym && w.source === source);
    const kinds: Partial<Record<BacktestKind, MoveStats>> = {};
    for (const kind of ALL_KINDS) {
      const ev = mine.filter((w) => !w.quiet && w.release.kind === kind).sort((a, b) => a.release.at - b.release.at);
      if (!ev.length) continue;
      const qu = mine.filter((w) => w.quiet && w.release.kind === kind);
      const down = new Array(MOVE_EDGES.length).fill(0);
      const up = new Array(MOVE_EDGES.length).fill(0);
      const big: number[] = [];
      for (const w of ev) {
        const d = moveDown(w.path!);
        const u = moveUp(w.path!);
        down[binOf(d)]++;
        up[binOf(u)]++;
        big.push(Math.max(d, u));
      }
      const levels = MOVE_LEVERAGES.flatMap((lev) => {
        const l = tally.get(`${sym}|${kind}|${lev}|long`);
        const s = tally.get(`${sym}|${kind}|${lev}|short`);
        return l && s ? [{ leverage: lev, long: { distance: l.distance, n: l.n, hits: l.hits, p: r(l.p / l.n, 4) }, short: { distance: s.distance, n: s.n, hits: s.hits, p: r(s.p / s.n, 4) } }] : [];
      });
      kinds[kind] = {
        windows: ev.length,
        from: iso(ev[0]!.release.at),
        to: iso(ev.at(-1)!.release.at),
        down,
        up,
        median: r(median(big), 4),
        max: r(Math.max(...big), 4),
        levels,
        quietMedian: qu.length ? r(median(qu.map((w) => Math.max(moveDown(w.path!), moveUp(w.path!)))), 4) : null,
      };
    }
    markets[sym] = { source, kinds };
  }
  return { v: 1, asOf, edges: MOVE_EDGES, markets };
}

/** The candles URL a window was scored on. */
export function candlesUrl(source: ChartSource, symbol: string, start: number): string {
  return source === "phoenix" ? phoenixCandlesUrl(symbol, start, WINDOW_MINUTES) : binanceKlinesUrl(symbol, start, WINDOW_MINUTES);
}
