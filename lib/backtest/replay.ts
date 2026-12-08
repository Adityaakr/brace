/**
 * The liq-odds backtest, pure part: freeze a quote the way the live engine
 * would, check it against a realized price path, and score the lot.
 *
 * Positions are a fixed ladder of isolated leverages, long and short, on each
 * market for each release (there is no record of who held what in 2025). Each
 * quote goes through `computeLiqOdds`, the function every live number comes
 * from, with inputs knowable before the window opens:
 *  - vol: the live rule. SOL and BTC use the config's fixed brief defaults;
 *    every other market uses its realized 30-day vol, which the backtest
 *    measures from the 30 days before each window (no look-ahead).
 *  - release jump: config (jumpSdFor), unchanged.
 *  - mark: the price at the window's open (T−30 min); the liquidation level is
 *    fixed in price from there, as a receipt fixes it.
 * A level counts as touched if the window's 1-minute low (longs) or high
 * (shorts) reaches it, the same rule receipts use.
 *
 * Scoring reuses lib/receipts/calibration (Brier, log loss, reliability
 * buckets). Quotes within one release are not independent (a ladder is
 * nested; BTC, ETH and SOL share the print), so every interval here comes
 * from resampling whole releases (cluster bootstrap), not from counting
 * quotes as independent draws.
 */
import { computeLiqOdds } from "@/lib/odds";
import { BUCKET_EDGES, scoreForecasts, type CalibrationStats } from "@/lib/receipts/calibration";
import type { EventDef, EventKind, Position, Side } from "@/lib/types";

/** Isolated leverages quoted per market, capped at the market's max. */
export const LADDER = [2, 3, 5, 7, 10, 15, 20, 25, 30, 40, 50, 75, 100] as const;

export function ladderFor(maxLeverage: number): number[] {
  return LADDER.filter((l) => l <= maxLeverage);
}

/** Phoenix maintenance: tier-1 initial-margin rate × the 50% maintenance factor. */
export function maintenanceRateFor(maxLeverage: number, maintenanceFactor = 0.5): number {
  return maxLeverage > 0 ? maintenanceFactor / maxLeverage : 0;
}

/** One minute of price: open/high/low/close. */
export interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

export interface WindowPath {
  /** Price at the window's open: the quote's mark. */
  open: number;
  low: number;
  high: number;
  /** Price at the window's close. */
  close: number;
  /** Minutes present / minutes in the window. */
  coverage: number;
  /** Largest 1-minute range in the release minute and the two after, over the window's median minute range. */
  spike: number | null;
  /** Share of minutes whose price did not move at all (a stale mark off-hours). */
  flat: number;
}

const MIN = 60_000;

/**
 * Reduce bars to the window [start, start + minutes). Null when no usable bar
 * exists. `releaseOffset` locates the release minute for the spike. Bars may
 * be coarser than a minute (`barMinutes`) when the window's edges fall on bar
 * edges: a bar's high and low are its minutes' extremes, so the window's are
 * unchanged; coverage counts bars, and the spike (a 1-minute measure) is null.
 */
export function windowPath(bars: readonly Bar[], start: number, minutes = 90, releaseOffset = 30, barMinutes = 1): WindowPath | null {
  const end = start + minutes * MIN;
  const inWin = bars.filter((b) => b.t >= start && b.t < end && b.h > 0 && b.l > 0).sort((a, b) => a.t - b.t);
  if (!inWin.length) return null;
  let low = Infinity;
  let high = -Infinity;
  const ranges: number[] = [];
  let flat = 0;
  for (const b of inWin) {
    if (b.l < low) low = b.l;
    if (b.h > high) high = b.h;
    ranges.push(Math.log(b.h / b.l));
    if (b.h === b.l) flat++;
  }
  const sorted = [...ranges].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const rel = start + releaseOffset * MIN;
  let relMax = -1;
  if (barMinutes === 1) for (const b of inWin) if (b.t >= rel && b.t < rel + 3 * MIN) relMax = Math.max(relMax, Math.log(b.h / b.l));
  const first = inWin[0]!;
  const step = barMinutes * MIN;
  return {
    open: first.o > 0 ? first.o : first.c,
    low,
    high,
    close: inWin.at(-1)!.c,
    coverage: new Set(inWin.map((b) => Math.floor(b.t / step))).size / (minutes / barMinutes),
    spike: relMax < 0 ? null : median > 0 ? relMax / median : relMax > 0 ? 99 : 1,
    flat: flat / inWin.length,
  };
}

/** Did the path reach the level `distance` away from its open, against `side`? */
export function touched(path: Pick<WindowPath, "open" | "low" | "high">, side: Side, distance: number): boolean {
  if (!(distance > 0)) return true;
  return side === "long" ? path.low <= path.open * (1 - distance) : path.high >= path.open * (1 + distance);
}

const HOURS_PER_YEAR = 365 * 24;

/**
 * Realized annual vol from hourly closes, as scripts/realized-vols.mjs computes
 * it (sample SD of hourly log returns × √(24·365)), rounded to 1% as config is.
 * Null with fewer than 48 returns.
 */
export function realizedVol(closes: readonly number[]): number | null {
  const rets: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const a = closes[i - 1]!;
    const b = closes[i]!;
    if (a > 0 && b > 0) rets.push(Math.log(b / a));
  }
  if (rets.length < 48) return null;
  const m = rets.reduce((a, x) => a + x, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, x) => a + (x - m) ** 2, 0) / (rets.length - 1));
  return Math.round(sd * Math.sqrt(HOURS_PER_YEAR) * 100) / 100;
}

export interface LadderQuote {
  leverage: number;
  side: Side;
  distance: number;
  /** Modeled liq odds through the window, with the release. */
  withEvent: number;
  /** The same position's quiet-day odds. */
  quiet: number;
}

/**
 * Quote the ladder exactly as the live engine would: a synthetic isolated
 * position at each leverage, priced by computeLiqOdds through `kind`.
 * `annualVol` overrides config only when given (the point-in-time realized vol
 * for markets the live engine prices from realized vol).
 */
export function quoteLadder(args: {
  symbol: string;
  maxLeverage: number;
  /** The engine's event kind (ENGINE_KIND maps a backtest release onto it). */
  kind: EventKind;
  releaseAt: number;
  mark: number;
  annualVol?: number;
}): LadderQuote[] {
  const m = maintenanceRateFor(args.maxLeverage);
  const event: EventDef = {
    id: `${args.kind}-${args.releaseAt}`,
    kind: args.kind,
    title: args.kind,
    short: args.kind,
    releaseAt: args.releaseAt,
    sourceZone: "America/New_York",
    source: { name: "backtest", url: "" },
    moves: ["crypto", "equities", "commodities", "fx"],
  };
  const out: LadderQuote[] = [];
  for (const leverage of ladderFor(args.maxLeverage)) {
    for (const side of ["long", "short"] as const) {
      const notional = 1000;
      const position: Position = {
        id: `backtest:0:1:${args.symbol}`,
        symbol: args.symbol,
        side,
        size: notional / args.mark,
        entryPrice: args.mark,
        markPrice: args.mark,
        notional,
        marginMode: "isolated",
        subaccountIndex: 1,
        collateral: notional / leverage,
        unrealizedPnl: 0,
        maintenanceRate: m,
        otherMaintenanceMargin: 0,
        phoenixLiquidationPrice: null,
        leverage,
      };
      const odds = computeLiqOdds(position, event, args.annualVol !== undefined ? { annualVol: args.annualVol, volSource: "realized" } : {});
      out.push({ leverage, side, distance: odds.distance, withEvent: odds.withEvent, quiet: odds.quiet });
    }
  }
  return out;
}

/** One scored quote. `cluster` groups quotes that share a release. */
export interface ScoredQuote {
  p: number;
  hit: boolean;
  cluster: string;
}

export interface BucketCi {
  lo: number;
  hi: number;
  n: number;
  hits: number;
  meanP: number;
  hitRate: number;
  /** 95% interval for hitRate from the cluster bootstrap; null with n = 0. */
  ci: [number, number] | null;
  /** Releases contributing at least one quote. */
  clusters: number;
}

export interface Summary {
  n: number;
  hits: number;
  clusters: number;
  brier: number | null;
  brierCi: [number, number] | null;
  logLoss: number | null;
  brierSkill: number | null;
  meanForecast: number | null;
  baseRate: number | null;
  expectedHits: number;
  /** 95% interval for realized hits / expected hits. */
  ratioCi: [number, number] | null;
  buckets: BucketCi[];
}

/** Small, fast, seedable PRNG (mulberry32): the bootstrap is reproducible. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pct(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * q)));
  return s[i]!;
}

const bucketOf = (p: number, edges: readonly number[]) => {
  for (let i = 0; i < edges.length - 1; i++) if (p >= edges[i]! && (p < edges[i + 1]! || i === edges.length - 2)) return i;
  return -1;
};

/**
 * Score quotes and put 95% intervals on the Brier score, each bucket's touched
 * share and realized ÷ expected touches by resampling whole releases.
 *
 * Each cluster is reduced once to per-bucket sums, so a replicate costs
 * O(clusters × buckets), not O(quotes): 2,000 replicates over ~10k quotes run
 * in a few milliseconds.
 */
export function summarize(quotes: readonly ScoredQuote[], opts: { reps?: number; seed?: number; edges?: readonly number[] } = {}): Summary {
  const edges = opts.edges ?? BUCKET_EDGES;
  const reps = opts.reps ?? 2000;
  const base: CalibrationStats = scoreForecasts(quotes, edges);
  const nb = edges.length - 1;
  // Per-cluster sufficient statistics.
  const byCluster = new Map<string, { n: number; hits: number; sq: number; sumP: number; bn: number[]; bh: number[] }>();
  for (const q of quotes) {
    let c = byCluster.get(q.cluster);
    if (!c) {
      c = { n: 0, hits: 0, sq: 0, sumP: 0, bn: new Array(nb).fill(0), bh: new Array(nb).fill(0) };
      byCluster.set(q.cluster, c);
    }
    const p = Math.min(1, Math.max(0, q.p));
    const y = q.hit ? 1 : 0;
    c.n++;
    c.hits += y;
    c.sq += (p - y) ** 2;
    c.sumP += p;
    const b = bucketOf(p, edges);
    if (b >= 0) {
      c.bn[b]!++;
      c.bh[b]! += y;
    }
  }
  const clusters = [...byCluster.values()];
  const k = clusters.length;
  const bucketClusters = new Array(nb).fill(0);
  for (const c of clusters) for (let b = 0; b < nb; b++) if (c.bn[b]! > 0) bucketClusters[b]++;

  let brierCi: [number, number] | null = null;
  let ratioCi: [number, number] | null = null;
  const bucketSamples: number[][] = Array.from({ length: nb }, () => []);
  if (k > 1 && reps > 0) {
    const rand = rng(opts.seed ?? 20261205);
    const briers: number[] = [];
    const ratios: number[] = [];
    const bn = new Array(nb).fill(0);
    const bh = new Array(nb).fill(0);
    for (let r = 0; r < reps; r++) {
      let n = 0;
      let hits = 0;
      let sq = 0;
      let sumP = 0;
      bn.fill(0);
      bh.fill(0);
      for (let i = 0; i < k; i++) {
        const c = clusters[Math.floor(rand() * k)]!;
        n += c.n;
        hits += c.hits;
        sq += c.sq;
        sumP += c.sumP;
        for (let b = 0; b < nb; b++) {
          bn[b] += c.bn[b]!;
          bh[b] += c.bh[b]!;
        }
      }
      if (n > 0) briers.push(sq / n);
      if (sumP > 0) ratios.push(hits / sumP);
      for (let b = 0; b < nb; b++) if (bn[b] > 0) bucketSamples[b]!.push(bh[b] / bn[b]);
    }
    if (briers.length) brierCi = [pct(briers, 0.025), pct(briers, 0.975)];
    if (ratios.length) ratioCi = [pct(ratios, 0.025), pct(ratios, 0.975)];
  }
  return {
    n: base.n,
    hits: base.hits,
    clusters: k,
    brier: base.brier,
    brierCi,
    logLoss: base.logLoss,
    brierSkill: base.brierSkill,
    meanForecast: base.meanForecast,
    baseRate: base.baseRate,
    expectedHits: base.expectedHits,
    ratioCi,
    buckets: base.buckets.map((b, i) => ({
      lo: b.lo,
      hi: b.hi,
      n: b.n,
      hits: b.hits,
      meanP: b.meanP,
      hitRate: b.hitRate,
      ci: b.n > 0 && bucketSamples[i]!.length > 10 ? [pct(bucketSamples[i]!, 0.025), pct(bucketSamples[i]!, 0.975)] : null,
      clusters: bucketClusters[i],
    })),
  };
}

/** One quote with the model's forecast and a baseline's, for a paired comparison. */
export interface PairedQuote {
  cluster: string;
  hit: boolean;
  /** The model's quote. */
  p: number;
  /** The baseline's forecast for the same position and window. */
  b: number;
}

export interface Comparison {
  n: number;
  clusters: number;
  model: { brier: number; logLoss: number };
  baseline: { brier: number; logLoss: number };
  /** 1 − model Brier ÷ baseline Brier: above 0, the model beats the baseline. */
  brierSkill: number | null;
  /** 95% intervals for (model − baseline), resampling whole releases. Below 0 favours the model. */
  brierDiffCi: [number, number] | null;
  logLossDiffCi: [number, number] | null;
}

/** Log-loss clamp, as lib/receipts/calibration: a 0% quote that was touched costs log(1e4), not infinity. */
const LL_EPS = 1e-4;
const logLoss = (p: number, y: number) => {
  const pc = Math.min(1 - LL_EPS, Math.max(LL_EPS, p));
  return -(y * Math.log(pc) + (1 - y) * Math.log(1 - pc));
};

/**
 * Brier and log loss of the model against a baseline on the same quotes, with
 * 95% intervals on the differences from a paired cluster bootstrap (whole
 * releases resampled, both forecasts kept together).
 */
export function compareForecasts(quotes: readonly PairedQuote[], opts: { reps?: number; seed?: number } = {}): Comparison {
  const byCluster = new Map<string, { n: number; sqM: number; sqB: number; llM: number; llB: number }>();
  for (const q of quotes) {
    let c = byCluster.get(q.cluster);
    if (!c) {
      c = { n: 0, sqM: 0, sqB: 0, llM: 0, llB: 0 };
      byCluster.set(q.cluster, c);
    }
    const y = q.hit ? 1 : 0;
    const p = Math.min(1, Math.max(0, q.p));
    const b = Math.min(1, Math.max(0, q.b));
    c.n++;
    c.sqM += (p - y) ** 2;
    c.sqB += (b - y) ** 2;
    c.llM += logLoss(p, y);
    c.llB += logLoss(b, y);
  }
  const cs = [...byCluster.values()];
  const tot = cs.reduce((a, c) => ({ n: a.n + c.n, sqM: a.sqM + c.sqM, sqB: a.sqB + c.sqB, llM: a.llM + c.llM, llB: a.llB + c.llB }), { n: 0, sqM: 0, sqB: 0, llM: 0, llB: 0 });
  const n = tot.n;
  let brierDiffCi: [number, number] | null = null;
  let logLossDiffCi: [number, number] | null = null;
  const reps = opts.reps ?? 2000;
  if (cs.length > 1 && reps > 0) {
    const rand = rng(opts.seed ?? 20261205);
    const db: number[] = [];
    const dl: number[] = [];
    for (let r = 0; r < reps; r++) {
      let m = 0;
      let sqM = 0;
      let sqB = 0;
      let llM = 0;
      let llB = 0;
      for (let i = 0; i < cs.length; i++) {
        const c = cs[Math.floor(rand() * cs.length)]!;
        m += c.n;
        sqM += c.sqM;
        sqB += c.sqB;
        llM += c.llM;
        llB += c.llB;
      }
      if (m > 0) {
        db.push((sqM - sqB) / m);
        dl.push((llM - llB) / m);
      }
    }
    if (db.length) {
      brierDiffCi = [pct(db, 0.025), pct(db, 0.975)];
      logLossDiffCi = [pct(dl, 0.025), pct(dl, 0.975)];
    }
  }
  const model = { brier: n ? tot.sqM / n : 0, logLoss: n ? tot.llM / n : 0 };
  const baseline = { brier: n ? tot.sqB / n : 0, logLoss: n ? tot.llB / n : 0 };
  return { n, clusters: cs.length, model, baseline, brierSkill: baseline.brier > 0 ? 1 - model.brier / baseline.brier : null, brierDiffCi, logLossDiffCi };
}

/**
 * Leave-one-release-out touched share: for each quote, the share of quotes in
 * the same group (`key`) touched in every other release. An honest naive
 * forecast, because it never sees its own release; null where no other
 * release has a quote in the group.
 */
export function leaveOneOutRates(quotes: readonly { cluster: string; hit: boolean; key: string }[]): (number | null)[] {
  const tot = new Map<string, { n: number; h: number }>();
  const own = new Map<string, { n: number; h: number }>();
  for (const q of quotes) {
    const t = tot.get(q.key) ?? { n: 0, h: 0 };
    t.n++;
    t.h += q.hit ? 1 : 0;
    tot.set(q.key, t);
    const k = `${q.key}\u0000${q.cluster}`;
    const o = own.get(k) ?? { n: 0, h: 0 };
    o.n++;
    o.h += q.hit ? 1 : 0;
    own.set(k, o);
  }
  return quotes.map((q) => {
    const t = tot.get(q.key)!;
    const o = own.get(`${q.key}\u0000${q.cluster}`)!;
    const n = t.n - o.n;
    return n > 0 ? (t.h - o.h) / n : null;
  });
}
