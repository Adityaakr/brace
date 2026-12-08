/**
 * Replay the liq-odds model on four years of past releases and score it.
 *
 *   pnpm backtest                 # fetch (or reuse the cache), replay, write docs/calibration/backtest*
 *   pnpm backtest --offline       # cache only: no network (fails on a cache miss)
 *   pnpm backtest --windows       # no network, no cache: re-quote the committed window paths
 *                                 # (docs/calibration/backtest-windows.csv) with the current model and rescore
 *   pnpm backtest --probe         # fetch only each market's first day on each source, print, exit
 *   --vol=config|rv7|rv30|ewma    # the vol each quote uses. config (default): SOL and BTC at config vol,
 *                                 # the rest at realized 30-day; rv7, rv30, ewma: every market at that
 *                                 # dataset column (ewma = the live v2 estimator on hourly closes)
 *   --out=<dir>                   # write the scores there instead of docs/calibration (the windows are
 *                                 # still read from docs/calibration)
 *
 * For every CPI print, jobs report, Fed decision, PCE, GDP advance estimate
 * and PPI from January 2023 to December 4, 2026 (lib/backtest/releases.ts,
 * each date read from BLS, BEA or the Fed) it freezes liq-odds quotes for a
 * ladder of isolated positions at the window's open, exactly as the live
 * engine would (lib/backtest/replay.ts), then checks each level against the
 * realized path of the 90-minute window. The same clock window on a nearby
 * quiet weekday is quoted with the quiet model and scored as a control.
 *
 * Two price sources, scored separately and never pooled:
 *  - phoenix:   Phoenix's own mark candles (perp-api.phoenix.trade), 15-minute
 *               bars whose extremes are the 1-minute extremes, for each market
 *               and release since its listing. The mark is what liquidates.
 *  - reference: Binance spot 1-minute klines (data-api.binance.vision) for every
 *               Phoenix crypto market with a Binance USDT pair, from 2023 or the
 *               pair's listing. Spot wicks more than Phoenix's mark (a median of
 *               venues), so it touches more.
 *
 * Read-only public data, no keys. Every response is cached on disk by URL
 * (.data/backtest-cache, gitignored), so a rerun replays offline in seconds.
 * Prints runtime, calls and bytes by host, cache hits and peak RSS.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ASSET_CLASS, BTC_VOL, EVENT_JUMP, JUMP_BETA, MODEL_VERSION, RELEASE_OFFSET_MINUTES, SOL_VOL, WINDOW_MINUTES, classifySymbol, jumpFor, jumpSdFor } from "@/config/models";
import snapshot from "@/lib/phoenix/markets-snapshot.json";
import { ALL_KINDS, CORE_KINDS, DATA_THROUGH, ENGINE_KIND, periodOf, quietOffsetDays, RELEASES, SECOND_TIER_KINDS, type BacktestKind, type Release } from "@/lib/backtest/releases";
import { compareForecasts, leaveOneOutRates, quoteLadder, realizedVol, summarize, windowPath, type Bar, type ScoredQuote, type Summary } from "@/lib/backtest/replay";
import { parseWindows, windowsCsv, type WindowRecord as WindowRecordOf } from "@/lib/backtest/windows";
import { QUOTE_COLUMNS, roundP, binanceKlinesUrl, phoenixCandlesUrl, RELIABILITY_EDGES, BINANCE_PAIR } from "@/lib/backtest/quotes";
import { ewmaVol } from "@/lib/phoenix/vol";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const OFFLINE = args.includes("--offline");
const FROM_WINDOWS = args.includes("--windows");
const PROBE = args.includes("--probe");
const CACHE = join(ROOT, ".data", "backtest-cache");
const DATA = join(ROOT, "docs", "calibration");
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const OUT = flag("out") ? resolve(flag("out")!) : DATA;
const VOL_MODES = ["config", "rv7", "rv30", "ewma"] as const;
type VolMode = (typeof VOL_MODES)[number];
const VOL_MODE = (flag("vol") ?? "config") as VolMode;
if (!VOL_MODES.includes(VOL_MODE)) throw new Error(`--vol must be one of ${VOL_MODES.join(", ")}`);
const REPS = 2000;
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const MIN_COVERAGE = 0.9;
/** Binance history starts here: a month before the first replayed release, for the vol input. */
const REFERENCE_FROM = Date.UTC(2022, 11, 1);

/** Markets the live engine prices from config vol (brief defaults); every other market uses realized 30-day vol. */
const CONFIG_VOL = new Set(["SOL", "BTC"]);

type SourceId = "phoenix" | "reference";
/**
 * Phoenix crypto markets whose Binance USDT pair is the same asset. Left out:
 * LIT (Binance's LIT is Litentry; Phoenix's is Lighter), CHIP, MEGA, MET and
 * AERO (Binance pairs listed in 2025–26 that could not be matched to
 * Phoenix's asset with certainty), MON (under 14 days of history), and the
 * markets with no Binance pair (ANSEM, BP, DRV, FARTCOIN, METADAO, ORE,
 * PEARL, PONS, SKR, STONK, VVV).
 */
const REFERENCE_SYMBOLS = [
  "BTC", "ETH", "SOL", "XRP", "DOGE", "BNB", "ADA", "AVAX", "LINK", "LTC", "NEAR", "SUI", "AAVE", "UNI", "TRX", "XLM", "ARB", "FIL", "FET", "RENDER",
  "WLD", "JUP", "JTO", "ENA", "TAO", "ONDO", "CRV", "ZEC", "kPEPE", "kSHIB", "kBONK", "VIRTUAL", "RAY", "ORCA", "ZRO", "PUMP", "XPL", "MORPHO", "HYPE",
];
const SOURCES: Record<SourceId, { label: string; url: string; symbols: string[] }> = {
  phoenix: {
    label: "Phoenix mark (15-minute candles)",
    url: "https://perp-api.phoenix.trade/v1/candles/BTC?timeframe=15m&limit=8",
    symbols: ["BTC", "ETH", "SOL", "HYPE", "SPY", "QQQ", "NVDA", "GOLD", "XRP", "DOGE", "SUI", "BNB", "LINK", "AVAX"],
  },
  reference: {
    label: "Binance spot (1-minute klines)",
    url: "https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=8",
    symbols: REFERENCE_SYMBOLS,
  },
};

// ---------- I/O: cached, bounded, retried ----------

const io = { calls: {} as Record<string, number>, bytes: {} as Record<string, number>, cacheHits: 0, retries: 0 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function limiter(n: number, gapMs: number) {
  let active = 0;
  let last = 0;
  const queue: (() => void)[] = [];
  return async <T,>(fn: () => Promise<T>): Promise<T> => {
    if (active >= n) await new Promise<void>((r) => queue.push(r));
    active++;
    const wait = last + gapMs - Date.now();
    last = Math.max(Date.now(), last + gapMs);
    if (wait > 0) await sleep(wait);
    try {
      return await fn();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
}
const LIMIT: Record<string, ReturnType<typeof limiter>> = {
  // Phoenix's public API allows a few calls a minute per IP, shared with every Brace server on the
  // machine: one at a time, 3 s apart, and a 429 waits out its retry-after.
  "perp-api.phoenix.trade": limiter(1, 3000),
  "data-api.binance.vision": limiter(6, 60),
};

async function getJson<T>(url: string): Promise<T | null> {
  const key = createHash("sha1").update(url).digest("hex");
  const file = join(CACHE, key.slice(0, 2), `${key}.json`);
  if (existsSync(file)) {
    io.cacheHits++;
    return JSON.parse(readFileSync(file, "utf8")) as T;
  }
  if (OFFLINE) throw new Error(`cache miss (offline): ${url}`);
  const host = new URL(url).host;
  const run = LIMIT[host] ?? limiter(2, 200);
  return run(async () => {
    for (let i = 0; ; i++) {
      try {
        const r = await fetch(url, { headers: { accept: "application/json", "user-agent": "brace-backtest/1.0" }, signal: AbortSignal.timeout(25_000) });
        const text = await r.text();
        io.calls[host] = (io.calls[host] ?? 0) + 1;
        io.bytes[host] = (io.bytes[host] ?? 0) + text.length;
        if (r.status === 429 || r.status >= 500 || /rate_limited/.test(text.slice(0, 64))) {
          throw Object.assign(new Error(`HTTP ${r.status}`), { retryAfterMs: Number(r.headers.get("retry-after") ?? 0) * 1000 });
        }
        if (!r.ok) return null;
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text);
        return JSON.parse(text) as T;
      } catch (e) {
        if (i >= 15) throw e;
        io.retries++;
        const after = (e as { retryAfterMs?: number }).retryAfterMs ?? 0;
        await sleep(Math.min(30_000, Math.max(after, 800 * 2 ** Math.min(i, 5))) + Math.random() * 1000);
      }
    }
  });
}

interface PhxCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  markOpen?: number;
  markHigh?: number;
  markLow?: number;
  markClose?: number;
}
type Kline = [number, string, string, string, string];

const markBar = (k: PhxCandle): Bar => ({ t: k.time, o: k.markOpen ?? k.open, h: k.markHigh ?? k.high, l: k.markLow ?? k.low, c: k.markClose ?? k.close });
const klineBar = (x: Kline): Bar => ({ t: +x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4] });

/**
 * Phoenix's public API allows only a few calls a minute per IP, so its windows
 * come from 15-minute mark candles: one call per market and release covers the
 * quiet window (5–9 days earlier) and the release window. Every window starts
 * and ends on a 15-minute mark, so the bars' highs and lows are exactly the
 * 1-minute extremes (checked against 1-minute candles: identical open, low and
 * high, and in lib/backtest's tests).
 */
const PHX_BAR_MINUTES = 15;
const phxSpans = new Map<string, Promise<Bar[]>>();
function phoenixSpan(symbol: string, release: Release): Promise<Bar[]> {
  const key = `${symbol}:${release.id}`;
  let p = phxSpans.get(key);
  if (!p) {
    const end = release.at + (WINDOW_MINUTES - RELEASE_OFFSET_MINUTES) * MIN;
    const start = release.at - RELEASE_OFFSET_MINUTES * MIN - (quietOffsetDays(release.at) ?? 0) * DAY;
    p = getJson<PhxCandle[]>(`https://perp-api.phoenix.trade/v1/candles/${symbol}?timeframe=15m&startTime=${start}&endTime=${end}&limit=1000`).then((c) =>
      (Array.isArray(c) ? c : []).map(markBar),
    );
    phxSpans.set(key, p);
  }
  return p;
}

async function minuteBars(source: SourceId, symbol: string, start: number, release: Release): Promise<Bar[]> {
  if (source === "phoenix") return phoenixSpan(symbol, release);
  const k = await getJson<Kline[]>(binanceKlinesUrl(symbol, start, WINDOW_MINUTES));
  return (Array.isArray(k) ? k : []).map(klineBar);
}

/** A market's whole hourly history on a source, in 1,000-hour calls on fixed edges (stable cache keys). */
const hoursMemo = new Map<string, Promise<Bar[]>>();
function allHours(source: SourceId, symbol: string, since: number): Promise<Bar[]> {
  const key = `${source}:${symbol}`;
  let p = hoursMemo.get(key);
  if (!p) {
    const to = DATA_THROUGH;
    const chunks: number[] = [];
    if (source === "phoenix") {
      // Phoenix: from the listing day, as the first runs fetched it.
      for (let t = Math.floor(since / DAY) * DAY; t < to; t += 1000 * HOUR) chunks.push(t);
    } else {
      // Binance: fixed edges from REFERENCE_FROM, skipping whole chunks before the pair existed.
      for (let t = REFERENCE_FROM; t < to; t += 1000 * HOUR) if (t + 1000 * HOUR > since) chunks.push(t);
    }
    p = Promise.all(
      chunks.map((t) =>
        source === "phoenix"
          ? getJson<PhxCandle[]>(`https://perp-api.phoenix.trade/v1/candles/${symbol}?timeframe=1h&startTime=${t}&endTime=${Math.min(to, t + 999 * HOUR)}&limit=1000`).then((c) =>
              (Array.isArray(c) ? c : []).map(markBar),
            )
          : getJson<Kline[]>(`https://data-api.binance.vision/api/v3/klines?symbol=${BINANCE_PAIR(symbol)}&interval=1h&startTime=${t}&endTime=${Math.min(to, t + 1000 * HOUR) - 1}&limit=1000`).then((k) =>
              (Array.isArray(k) ? k : []).map(klineBar),
            ),
      ),
    ).then((parts) => parts.flat().sort((a, b) => a.t - b.t));
    hoursMemo.set(key, p);
  }
  return p;
}

/** Hourly closes for the 30 days before `end` (the vol input, no look-ahead). */
async function hourlyBars(source: SourceId, symbol: string, end: number, since: number): Promise<{ t: number; c: number }[]> {
  // Hour-aligned, as the first runs' per-window calls were.
  const s = Math.floor((end - 30 * DAY) / HOUR) * HOUR;
  const e = Math.floor(end / HOUR) * HOUR;
  const hours = await allHours(source, symbol, since);
  return hours.filter((k) => k.t >= Math.max(s, source === "phoenix" ? since : 0) && k.t < e).map((k) => ({ t: k.t, c: k.c }));
}

/**
 * First day each market traded on each source. Phoenix backfills flat daily
 * candles before a listing, so "has candles" is not "was listed": the first
 * day with trades is. Binance: the first daily kline of the USDT pair since
 * December 2022 (none: no pair).
 */
async function listings(source: SourceId, symbols: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const s of symbols) {
    if (source === "phoenix") {
      const c = await getJson<(PhxCandle & { tradeCount?: number })[]>(
        `https://perp-api.phoenix.trade/v1/candles/${s}?timeframe=1d&startTime=${Date.UTC(2024, 11, 1)}&endTime=${Date.UTC(2026, 11, 1)}&limit=1000`,
      );
      const first = (Array.isArray(c) ? c : []).filter((k) => (k.tradeCount ?? 0) > 0).sort((a, b) => a.time - b.time)[0];
      out[s] = first ? first.time : Infinity;
    } else {
      const k = await getJson<Kline[]>(`https://data-api.binance.vision/api/v3/klines?symbol=${BINANCE_PAIR(s)}&interval=1d&startTime=${REFERENCE_FROM}&limit=1`);
      out[s] = Array.isArray(k) && k[0] ? +k[0][0] : Infinity;
    }
  }
  return out;
}
/** A market needs this much trading history before a window: enough for its realized-vol input. */
const MIN_HISTORY_DAYS = 14;

// ---------- Replay ----------

const MAX_LEV: Record<string, number> = Object.fromEntries(
  (snapshot as { markets: { symbol: string; leverageTiers: { maxLeverage: number }[] }[] }).markets.map((m) => [m.symbol, m.leverageTiers[0]?.maxLeverage ?? 0]),
);

type WindowRecord = WindowRecordOf<SourceId>;
const LISTED: Record<SourceId, Record<string, number>> = { phoenix: {}, reference: {} };

/** One window's realized path and vol input, fetched (or from the cache). */
async function loadWindow(source: SourceId, release: Release, symbol: string, quiet: boolean): Promise<WindowRecord> {
  const offsetDays = quiet ? quietOffsetDays(release.at) : 0;
  const start = release.at - RELEASE_OFFSET_MINUTES * MIN - (offsetDays ?? 0) * DAY;
  const cls = classifySymbol(symbol, ASSET_CLASS[symbol]);
  const jumpSd = quiet ? 0 : jumpSdFor(symbol, cls, ENGINE_KIND[release.kind]);
  const rec: WindowRecord = { source, release, symbol, quiet, start, offsetDays: offsetDays ?? -1, path: null, vol: null, volSource: CONFIG_VOL.has(symbol) ? "config" : "realized", rv7: null, rv30: null, ewma: null, jumpSd, used: false };
  if (offsetDays === null) return { ...rec, why: "no quiet weekday nearby" };
  const listed = LISTED[source][symbol] ?? Infinity;
  if (start < listed + MIN_HISTORY_DAYS * DAY) return { ...rec, why: source === "phoenix" ? "not listed on Phoenix yet" : listed === Infinity ? "no Binance USDT pair" : "not listed on Binance yet" };
  const bars = await minuteBars(source, symbol, start, release);
  rec.path = windowPath(bars, start, WINDOW_MINUTES, RELEASE_OFFSET_MINUTES, source === "phoenix" ? PHX_BAR_MINUTES : 1);
  if (!rec.path) return { ...rec, why: "no data" };
  if (rec.path.coverage < MIN_COVERAGE) return { ...rec, why: `coverage ${(rec.path.coverage * 100).toFixed(0)}%` };
  // Realized vol for every market, so a model on another vol source can be rescored from the dataset.
  const hours = await hourlyBars(source, symbol, start, listed);
  const closes = hours.map((h) => h.c);
  rec.rv30 = realizedVol(closes);
  rec.rv7 = realizedVol(closes.slice(-7 * 24 - 1));
  // The live v2 estimator (3-day half-life EWMA over 30 days), here on hourly closes instead of 1-minute marks.
  const ewma = ewmaVol([{ t: Float64Array.from(hours, (h) => h.t), c: Float64Array.from(closes), minutes: 60 }], start);
  rec.ewma = ewma ? +ewma.annualVol.toFixed(4) : null;
  if (CONFIG_VOL.has(symbol)) rec.vol = symbol === "SOL" ? SOL_VOL : BTC_VOL;
  else {
    rec.vol = rec.rv30;
    if (rec.vol === null) return { ...rec, why: "under 48 h of hourly history for vol" };
  }
  rec.used = true;
  return rec;
}

/** The vol a window's quotes use under --vol; undefined = the engine's config vol. */
function volInput(rec: WindowRecord): number | undefined {
  const measured = VOL_MODE === "ewma" ? rec.ewma : VOL_MODE === "rv7" ? rec.rv7 : VOL_MODE === "rv30" ? rec.rv30 : null;
  if (measured !== null && measured > 0) return measured;
  return CONFIG_VOL.has(rec.symbol) ? undefined : rec.vol!;
}

interface Row {
  source: SourceId;
  release: string;
  kind: BacktestKind;
  symbol: string;
  window: "event" | "quiet";
  leverage: number;
  side: "long" | "short";
  distance: number;
  /** The quote scored: with the release on release windows, the quiet model on quiet windows (4 significant digits, as written). */
  p: number;
  /** The same position's quiet-model quote (the no-jump baseline on release windows). */
  pNoJump: number;
  hit: boolean;
  vol: number;
  jumpSd: number;
}

/** Freeze the ladder's quotes at the window's open with the current model, and score each against the path. */
function scoreWindow(rec: WindowRecord): Row[] {
  const { source, release, symbol, quiet } = rec;
  const path = rec.path!;
  const kind = ENGINE_KIND[release.kind];
  const jumpSd = jumpSdFor(symbol, classifySymbol(symbol, ASSET_CLASS[symbol]), kind);
  rec.jumpSd = quiet ? 0 : jumpSd;
  const maxLeverage = MAX_LEV[symbol] ?? 10;
  const annualVol = volInput(rec);
  const ladder = quoteLadder({ symbol, maxLeverage, kind, releaseAt: release.at, mark: path.open, ...(annualVol === undefined ? {} : { annualVol }) });
  return ladder.map((q) => {
    const distance = +q.distance.toFixed(5);
    return {
      source,
      release: release.id,
      kind: release.kind,
      symbol,
      window: quiet ? "quiet" : "event",
      leverage: q.leverage,
      side: q.side,
      distance,
      p: roundP(quiet ? q.quiet : q.withEvent),
      pNoJump: roundP(q.quiet),
      // The level as written (5 decimals), so the CSV alone reproduces every outcome.
      hit: q.side === "long" ? path.low <= path.open * (1 - distance) : path.high >= path.open * (1 + distance),
      vol: annualVol ?? (symbol === "SOL" ? SOL_VOL : BTC_VOL),
      jumpSd: quiet ? 0 : +jumpSd.toFixed(5),
    };
  });
}

async function mapLimit<T, R>(xs: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(xs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < xs.length) {
        const i = next++;
        out[i] = await fn(xs[i]!);
      }
    }),
  );
  return out;
}

// ---------- Run ----------

const t0 = performance.now();
const WINDOWS_FILE = join(DATA, "backtest-windows.csv");
let recs: WindowRecord[];
if (FROM_WINDOWS) {
  recs = parseWindows<SourceId>(readFileSync(WINDOWS_FILE, "utf8"));
} else {
  for (const source of Object.keys(SOURCES) as SourceId[]) LISTED[source] = await listings(source, SOURCES[source].symbols);
  if (PROBE) {
    for (const source of Object.keys(SOURCES) as SourceId[]) {
      const rows = Object.entries(LISTED[source]).sort((a, b) => a[1] - b[1]);
      console.log(`${source}: ${rows.map(([s, t]) => `${s} ${Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : "-"}`).join(", ")}`);
    }
    process.exit(0);
  }
  const jobs: { source: SourceId; release: Release; symbol: string; quiet: boolean }[] = [];
  for (const source of Object.keys(SOURCES) as SourceId[]) {
    // Only markets the source has: a symbol with no listing on a source adds no rows at all.
    const symbols = SOURCES[source].symbols.filter((s) => Number.isFinite(LISTED[source][s]));
    for (const release of RELEASES) {
      for (const symbol of symbols) {
        jobs.push({ source, release, symbol, quiet: false }, { source, release, symbol, quiet: true });
      }
    }
  }
  let done = 0;
  const load = async (j: (typeof jobs)[number]) => {
    const r = await loadWindow(j.source, j.release, j.symbol, j.quiet).catch(
      (e: unknown): WindowRecord => ({ ...j, start: 0, offsetDays: -1, path: null, vol: null, volSource: "config", rv7: null, rv30: null, ewma: null, jumpSd: 0, used: false, why: `error: ${e instanceof Error ? e.message : String(e)}` }),
    );
    if (++done % 500 === 0) console.error(`  ${done}/${jobs.length} windows`);
    return r;
  };
  // One pool per source, run side by side: Phoenix's one-call-at-a-time limit must not hold up Binance.
  const parts = await Promise.all((Object.keys(SOURCES) as SourceId[]).map((s) => mapLimit(jobs.filter((j) => j.source === s), s === "phoenix" ? 2 : 8, load)));
  recs = parts.flat();
}
const fetchMs = performance.now() - t0;

const t1 = performance.now();
const rows = recs.filter((r) => r.used).flatMap(scoreWindow);

const toScored = (xs: Row[]): ScoredQuote[] => xs.map((r) => ({ p: r.p, hit: r.hit, cluster: r.release }));
const INFORMATIVE = 0.01;
function block(xs: Row[], reps = REPS) {
  return { all: summarize(toScored(xs), { reps }), informative: summarize(toScored(xs.filter((r) => r.p >= INFORMATIVE)), { reps }) };
}
const compact = (s: Summary) => ({ ...s, buckets: s.buckets.filter((b) => b.n > 0) });
const slice = (xs: Row[], reps = 1000) => {
  const s = summarize(toScored(xs), { reps });
  return { n: s.n, hits: s.hits, clusters: s.clusters, brier: s.brier, brierCi: s.brierCi, logLoss: s.logLoss, expectedHits: s.expectedHits, ratioCi: s.ratioCi };
};

const RELEASE_AT = new Map(RELEASES.map((r) => [r.id, r.at]));
const at = (r: Row) => RELEASE_AT.get(r.release)!;
const Y2026 = Date.UTC(2026, 0, 1);
const YEARS = [2023, 2024, 2025, 2026];
const OOS = ["pre-fit", "touch-fit", "jump-fit"] as const;

/** Leave-one-release-out naive forecasts for release-window quotes: the honest baselines. */
function baselines(ev: Row[]) {
  const q = ev.map((r) => ({ cluster: r.release, hit: r.hit }));
  const clim = leaveOneOutRates(q.map((x) => ({ ...x, key: "all" })));
  const lev = leaveOneOutRates(ev.map((r) => ({ cluster: r.release, hit: r.hit, key: `${r.symbol}:${r.leverage}` })));
  const paired = (b: (i: number) => number) => compareForecasts(ev.map((r, i) => ({ cluster: r.release, hit: r.hit, p: r.p, b: b(i) })), { reps: REPS });
  return {
    climatology: paired((i) => clim[i] ?? 0),
    leverage: paired((i) => lev[i] ?? clim[i] ?? 0),
    noJump: paired((i) => ev[i]!.pNoJump),
  };
}

function seriesOf(source: SourceId, kinds: readonly BacktestKind[]) {
  const mine = rows.filter((r) => r.source === source && kinds.includes(r.kind));
  const ev = mine.filter((r) => r.window === "event");
  const qu = mine.filter((r) => r.window === "quiet");
  const used = recs.filter((r) => r.source === source && r.used && kinds.includes(r.release.kind));
  const evUsed = used.filter((r) => !r.quiet);
  const releasesUsed = [...new Set(evUsed.map((r) => r.release.id))];
  const spanAt = evUsed.map((r) => r.release.at);
  const e = block(ev);
  const q = block(qu);
  const levels = [...new Set(ev.map((r) => r.leverage))].sort((a, b) => a - b);
  const symbols = [...new Set(evUsed.map((r) => r.symbol))];
  return {
    label: SOURCES[source].label,
    kinds,
    symbols,
    releases: releasesUsed.length,
    byKindReleases: Object.fromEntries(kinds.map((k) => [k, releasesUsed.filter((id) => id.startsWith(`${k}-`)).length])),
    windows: { event: evUsed.length, quiet: used.length - evUsed.length },
    excluded: recs.filter((r) => r.source === source && !r.used && kinds.includes(r.release.kind)).length,
    span: spanAt.length ? { from: new Date(Math.min(...spanAt)).toISOString(), to: new Date(Math.max(...spanAt)).toISOString() } : null,
    event: { all: compact(e.all), informative: compact(e.informative) },
    quiet: { all: compact(q.all), informative: compact(q.informative) },
    /** Finer buckets for the reliability diagram, with 95% intervals. */
    reliability: summarize(toScored(ev), { reps: REPS, edges: RELIABILITY_EDGES }).buckets.filter((b) => b.n > 0),
    baselines: ev.length ? baselines(ev) : null,
    byKind: Object.fromEntries(kinds.map((k) => [k, { ...slice(ev.filter((r) => r.kind === k)), quiet: slice(qu.filter((r) => r.kind === k)) }])),
    bySymbol: Object.fromEntries(
      symbols.map((sym) => {
        const xs = ev.filter((r) => r.symbol === sym);
        const inf = xs.filter((r) => r.p >= INFORMATIVE);
        const w = evUsed.filter((r) => r.symbol === sym);
        return [
          sym,
          {
            ...slice(xs),
            maxLeverage: MAX_LEV[sym] ?? null,
            from: new Date(Math.min(...w.map((r) => r.release.at))).toISOString(),
            informative: { n: inf.length, hits: inf.filter((r) => r.hit).length, expectedHits: inf.reduce((a, r) => a + r.p, 0) },
            quiet: slice(qu.filter((r) => r.symbol === sym), 0),
          },
        ];
      }),
    ),
    // Before 2026 vs 2026: the v2 jump fits saw 2026's releases only, so the earlier period is out of sample for them.
    byPeriod: Object.fromEntries(
      (
        [
          ["before-2026", 0, Y2026],
          ["2026", Y2026, Infinity],
        ] as const
      ).map(([label, from, to]) => {
        const inP = (r: Row) => at(r) >= from && at(r) < to;
        return [label, { event: slice(ev.filter(inP)), quiet: slice(qu.filter(inP)) }];
      }),
    ),
    byYear: Object.fromEntries(YEARS.map((y) => [y, { event: slice(ev.filter((r) => new Date(at(r)).getUTCFullYear() === y)), quiet: slice(qu.filter((r) => new Date(at(r)).getUTCFullYear() === y)) }])),
    /** pre-fit: before Dec 2024, seen by neither the jump fit nor the touch factor; touch-fit: Dec 2024 – 2025; jump-fit: 2026. */
    bySample: Object.fromEntries(OOS.map((k) => [k, { event: slice(ev.filter((r) => periodOf(at(r)) === k)), quiet: slice(qu.filter((r) => periodOf(at(r)) === k)) }])),
    byLeverage: levels.map((lev) => {
      const xs = ev.filter((r) => r.leverage === lev);
      const s = summarize(toScored(xs), { reps: 1000, edges: [0, 1] });
      const b = s.buckets[0]!;
      return { leverage: lev, n: s.n, hits: s.hits, clusters: s.clusters, meanP: b.meanP, hitRate: b.hitRate, ci: b.ci, symbols: new Set(xs.map((r) => r.symbol)).size };
    }),
  };
}

const series: Record<string, unknown> = {};
const secondTier: Record<string, unknown> = {};
for (const source of Object.keys(SOURCES) as SourceId[]) {
  series[source] = seriesOf(source, CORE_KINDS);
  secondTier[source] = seriesOf(source, SECOND_TIER_KINDS);
}

/**
 * The latest releases, quote against outcome: BTC, ETH and SOL at 20x and at
 * each market's top tier, on Phoenix's mark where the window was scored there,
 * else Binance spot. Each row carries the public URL of the candles it was
 * checked against.
 */
const RECENT_SYMBOLS = ["BTC", "ETH", "SOL"];
const recentReleases = [...new Set(rows.filter((r) => r.window === "event").map((r) => r.release))].sort((a, b) => RELEASE_AT.get(b)! - RELEASE_AT.get(a)!).slice(0, 12);
const recent = recentReleases.map((id) => {
  const release = RELEASES.find((r) => r.id === id)!;
  return {
    id,
    kind: release.kind,
    at: new Date(release.at).toISOString(),
    ...(release.also ? { also: release.also } : {}),
    markets: RECENT_SYMBOLS.flatMap((symbol) => {
      const w = (["phoenix", "reference"] as const).map((source) => recs.find((r) => r.source === source && r.used && !r.quiet && r.release.id === id && r.symbol === symbol)).find(Boolean);
      if (!w) return [];
      const quotes = rows.filter((r) => r.source === w.source && r.window === "event" && r.release === id && r.symbol === symbol);
      const top = Math.max(...quotes.map((r) => r.leverage));
      const pick = (lev: number) =>
        Object.fromEntries((["long", "short"] as const).map((side) => {
          const q = quotes.find((r) => r.leverage === lev && r.side === side)!;
          return [side, { p: q.p, hit: q.hit, distance: q.distance }];
        }));
      return [
        {
          symbol,
          source: w.source,
          open: w.path!.open,
          low: w.path!.low,
          high: w.path!.high,
          close: w.path!.close,
          at20: quotes.some((r) => r.leverage === 20) ? pick(20) : null,
          top: { leverage: top, ...pick(top) },
          data: w.source === "phoenix" ? phoenixCandlesUrl(symbol, w.start, WINDOW_MINUTES) : binanceKlinesUrl(symbol, w.start, WINDOW_MINUTES),
        },
      ];
    }),
  };
});
const scoreMs = performance.now() - t1;

const releaseSpike = (id: string, source: SourceId) => {
  const r = recs.find((x) => x.source === source && !x.quiet && x.release.id === id && x.symbol === "BTC" && x.path);
  return r?.path?.spike != null ? +r.path.spike.toFixed(1) : null;
};
const releases = RELEASES.map((r) => ({
  id: r.id,
  kind: r.kind,
  at: new Date(r.at).toISOString(),
  ...(r.also ? { also: r.also } : {}),
  spike: { reference: releaseSpike(r.id, "reference") },
  quietOffsetDays: quietOffsetDays(r.at),
}));

const excludedByReason = Object.fromEntries(
  (Object.keys(SOURCES) as SourceId[]).map((source) => {
    const counts: Record<string, number> = {};
    for (const r of recs) if (r.source === source && !r.used) counts[(r.why ?? "").replace(/coverage \d+%/, "coverage under 90%")] = (counts[(r.why ?? "").replace(/coverage \d+%/, "coverage under 90%")] ?? 0) + 1;
    return [source, counts];
  }),
);

const usage = process.resourceUsage();
const symbolsScored = [...new Set(rows.map((r) => r.symbol))];
const summary = {
  asOf: new Date().toISOString(),
  dataThrough: new Date(DATA_THROUGH).toISOString(),
  generatedBy: "scripts/backtest.mts (pnpm backtest)",
  dataset: "docs/calibration/backtest-windows.csv: every window's open, low, high, close, coverage, vol input, realized 7- and 30-day vol and live-style EWMA vol; pnpm backtest --windows re-quotes it with the current model, offline",
  method: {
    positions: "Isolated ladder per market: 2x up to the market's max leverage (2, 3, 5, 7, 10, 15, 20, 25, 30, 40, 50, 75, 100), long and short; maintenance = tier-1 initial margin × 50% (Phoenix's current tiers).",
    quote: "computeLiqOdds (lib/odds), frozen at the window's open, T−30 min, with the vol in model.vol (default: SOL and BTC from config, other markets' realized 30-day vol from the 30 days before the window). Release jump from config: fitted for CPI, jobs and Fed, the engine's prior for PCE and GDP, and its generic 'other' prior for PPI. Quotes are rounded to 4 significant digits and scored as written.",
    outcome: "Touched if the window's low (longs) or high (shorts) reaches the quoted level, T−30 to T+60: Binance 1-minute klines; Phoenix 15-minute mark candles, whose highs and lows are the 1-minute extremes (every window starts and ends on a 15-minute edge). Windows under 90% coverage are left out.",
    quiet: "Control: the same clock window on the nearest weekday 5–9 days earlier with no scheduled release, quoted with the quiet model.",
    intervals: "95% intervals from resampling whole releases (cluster bootstrap, 2,000 replicates, fixed seed).",
    informative: "Informative = quotes of at least 1%, so near-certain 'no' quotes at low leverage cannot flatter the score.",
    baselines: "Naive forecasts on the same release-window quotes, each scored leave-one-release-out (never seeing its own release): climatology = the share of all quotes touched; leverage = the share touched at the same market and leverage; no jump = the model's own quiet quote. Differences carry paired cluster-bootstrap intervals.",
  },
  window: { minutes: WINDOW_MINUTES, releaseOffsetMinutes: RELEASE_OFFSET_MINUTES },
  model: {
    version: MODEL_VERSION,
    vol:
      VOL_MODE === "config"
        ? { mode: VOL_MODE, SOL: SOL_VOL, BTC: BTC_VOL, others: "realized 30-day, point in time" }
        : { mode: VOL_MODE, all: `every market at its ${VOL_MODE === "ewma" ? "3-day half-life EWMA (the live v2 estimator) on hourly closes" : `realized ${VOL_MODE.slice(2)} vol`}, point in time` },
    jumpBtcPrior: Object.fromEntries(ALL_KINDS.map((k) => [k, EVENT_JUMP[ENGINE_KIND[k]].crypto])),
    jumpBeta: JUMP_BETA,
    jumpSdUsed: Object.fromEntries(symbolsScored.map((s) => [s, Object.fromEntries(ALL_KINDS.map((k) => [k, +jumpSdFor(s, classifySymbol(s, ASSET_CLASS[s]), ENGINE_KIND[k]).toFixed(5)]))])),
    jumpSourceUsed: Object.fromEntries(symbolsScored.map((s) => [s, Object.fromEntries(ALL_KINDS.map((k) => [k, jumpFor(s, classifySymbol(s, ASSET_CLASS[s]), ENGINE_KIND[k]).source]))])),
  },
  sources: Object.fromEntries((Object.keys(SOURCES) as SourceId[]).map((s) => [s, { label: SOURCES[s].label, url: SOURCES[s].url, tried: SOURCES[s].symbols.length }])),
  listings: Object.fromEntries(
    (Object.keys(SOURCES) as SourceId[]).map((s) => [s, Object.fromEntries(Object.entries(LISTED[s]).map(([k, t]) => [k, Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null]))]),
  ),
  releases,
  releasesScored: new Set(rows.filter((r) => r.window === "event").map((r) => r.release)).size,
  series,
  secondTier,
  recent,
  excludedByReason,
  run: {
    mode: FROM_WINDOWS ? "windows" : OFFLINE ? "offline" : "fetch",
    windows: recs.length,
    quotes: rows.length,
    fetchMs: Math.round(fetchMs),
    scoreMs: Math.round(scoreMs),
    calls: io.calls,
    bytes: io.bytes,
    cacheHits: io.cacheHits,
    retries: io.retries,
    peakRssMb: Math.round(usage.maxRSS / 1024),
  },
};

mkdirSync(OUT, { recursive: true });
if (FROM_WINDOWS) {
  // The window file carries no listing dates: keep the committed ones.
  const prev = JSON.parse(readFileSync(join(DATA, "backtest.json"), "utf8")) as { listings?: unknown };
  if (prev.listings) summary.listings = prev.listings as typeof summary.listings;
}
writeFileSync(join(OUT, "backtest.json"), JSON.stringify(summary, null, 1) + "\n");
const csv = [
  QUOTE_COLUMNS.join(","),
  ...rows.map((r) => [r.source, r.release, r.kind, r.symbol, r.window, r.leverage, r.side, r.distance.toFixed(5), r.p, r.pNoJump, r.hit ? 1 : 0, r.vol, r.jumpSd].join(",")),
].join("\n");
writeFileSync(join(OUT, "backtest-quotes.csv"), csv + "\n");
const excluded = recs.filter((r) => !r.used).map((r) => `${r.source} ${r.release.id} ${r.symbol}${r.quiet ? " (quiet)" : ""}: ${r.why}`);
writeFileSync(join(OUT, "backtest-excluded.txt"), excluded.join("\n") + "\n");
if (!FROM_WINDOWS) writeFileSync(join(OUT, "backtest-windows.csv"), windowsCsv(recs));

const fmtS = (s: Summary) =>
  `n=${s.n} hits=${s.hits} exp=${s.expectedHits.toFixed(1)} brier=${s.brier?.toFixed(4)} [${s.brierCi?.map((x) => x.toFixed(4)).join("–")}] ratio CI ${s.ratioCi?.map((x) => x.toFixed(2)).join("–")} releases=${s.clusters}`;
for (const [group, m] of [
  ["core", series],
  ["second tier", secondTier],
] as const) {
  for (const [k, v] of Object.entries(m) as [string, { event: { all: Summary; informative: Summary }; quiet: { all: Summary } }][]) {
    console.log(`${group} ${k}: event ${fmtS(v.event.all)}\n  informative ${fmtS(v.event.informative)}\n  quiet ${fmtS(v.quiet.all)}`);
  }
}
console.log(
  `windows ${recs.length}, quotes ${rows.length}, fetch ${(fetchMs / 1000).toFixed(1)} s, score ${scoreMs.toFixed(0)} ms, calls ${JSON.stringify(io.calls)}, bytes ${JSON.stringify(io.bytes)}, cache hits ${io.cacheHits}, retries ${io.retries}, peak RSS ${summary.run.peakRssMb} MB`,
);
