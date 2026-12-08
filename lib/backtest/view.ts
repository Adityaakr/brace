/**
 * What /calibration shows from the backtest, as plain numbers: every figure on
 * the page comes from here, and lib/backtest/view.test.ts checks each one
 * against docs/calibration/backtest.json and against a recount of
 * backtest-quotes.csv. Pure; nothing is fetched or rounded here (the page
 * formats).
 */
import { BACKTEST, BACKTEST_KIND_LABEL, BACKTEST_KINDS, BACKTEST_SAMPLES, BACKTEST_SOURCES, SECOND_TIER, ratio, type Backtest, type BacktestBucket, type BacktestSample, type BacktestSeries, type BacktestSlice, type BacktestSource, type BaselineComparison, type Ci, type RecentRelease } from "./dataset";
import { ASSET_CLASS, BTC_VOL, SOL_VOL, classifySymbol } from "@/config/models";
import snapshot from "@/lib/phoenix/markets-snapshot.json";
import type { BacktestKind } from "./releases";

export type Tier = "core" | "second";

export interface RatioRow {
  key: string;
  label: string;
  /** Second line of the label (sample sizes, dates). */
  sub?: string;
  source: BacktestSource;
  n: number;
  hits: number;
  expected: number;
  /** hits ÷ expected; null with nothing expected. */
  ratio: number | null;
  ratioCi: Ci | null;
  releases: number;
  brier: number | null;
}

export interface WeakSpot {
  key: string;
  title: string;
  body: string;
}

export const SOURCE_SHORT: Record<BacktestSource, string> = { reference: "Binance spot", phoenix: "Phoenix mark" };

export const SAMPLE_LABEL: Record<BacktestSample, { label: string; sub: string }> = {
  "pre-fit": { label: "Jan 2023 – Nov 2024", sub: "Out of sample: no fit saw these" },
  "touch-fit": { label: "Dec 2024 – Dec 2025", sub: "Touch factor chosen with these in view" },
  "jump-fit": { label: "2026", sub: "Jumps fitted on these" },
};

/** What the backtest does not cover, and why. Checked on the date given. */
export const GAPS: { key: string; title: string; body: string }[] = [
  {
    key: "unlocks",
    title: "Token unlocks",
    body: "Not scored. The calendar takes unlock dates from DefiLlama, whose unlock history API is paid (HTTP 402 on Dec 8, 2026), and no free source has timestamped past unlocks. The model adds no jump for unlocks.",
  },
  {
    key: "earnings",
    title: "Earnings",
    body: "Not scored. There is no free after-hours 1-minute history for the stock perps before their Phoenix listings, and the few earnings since listing are too few to score.",
  },
  {
    key: "funding",
    title: "Funding and option expiries",
    body: "Not scored as events. The model adds no jump for a funding time or an option expiry, so a window around one is quoted exactly as a quiet window, and the quiet control windows already score exactly those quotes.",
  },
];

/** Phoenix's markets (snapshot) that the backtest does not score, by asset class. */
export function unscoredMarkets(b: Backtest = BACKTEST) {
  const snap = snapshot as { asOf: string; markets: { symbol: string; metadata?: { assetClass?: string } }[] };
  const scored = new Set(BACKTEST_SOURCES.flatMap((src) => b.series[src]?.symbols ?? []));
  const by: Record<string, string[]> = {};
  for (const m of snap.markets) {
    if (scored.has(m.symbol)) continue;
    const c = classifySymbol(m.symbol, m.metadata?.assetClass ?? ASSET_CLASS[m.symbol]);
    (by[c] ??= []).push(m.symbol);
  }
  return { asOf: snap.asOf, total: snap.markets.length, scored: scored.size, by };
}

function marketsGap(b: Backtest): { key: string; title: string; body: string } {
  const u = unscoredMarkets(b);
  const n = (k: string) => u.by[k]?.length ?? 0;
  const off = u.total - u.scored;
  const day = new Date(u.asOf).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const nonCrypto = [n("equities") && `${n("equities")} stock and ETF perps`, n("commodities") && `${n("commodities")} commodities`, n("fx") && `${n("fx")} FX pairs`].filter(Boolean).join(", ");
  return {
    key: "markets",
    title: `${off} of Phoenix's ${u.total} markets`,
    body:
      `Not scored (Phoenix's market list of ${day}). ${nonCrypto ? `${nonCrypto}: no free 1-minute history covers them before their Phoenix listings, and Phoenix's API allows only a few calls a minute, so this run scored Phoenix's mark for four of its non-crypto markets (GOLD, NVDA, SPY and QQQ) and not the rest. ` : ""}` +
      (n("crypto") ? `${n("crypto")} crypto markets have no Binance USDT pair that is certainly the same asset (${u.by.crypto!.join(", ")}).` : ""),
  };
}

const label = (k: BacktestKind) => BACKTEST_KIND_LABEL[k];

function row(key: string, labelText: string, source: BacktestSource, s: BacktestSlice, sub?: string): RatioRow {
  return { key, label: labelText, ...(sub ? { sub } : {}), source, n: s.n, hits: s.hits, expected: s.expectedHits, ratio: ratio(s), ratioCi: s.ratioCi, releases: s.clusters, brier: s.brier };
}

/** A ratio's interval excludes 1: the model was off by more than noise. */
export function offBeyondNoise(r: { ratioCi: Ci | null }): "under" | "over" | null {
  if (!r.ratioCi) return null;
  if (r.ratioCi[0] > 1) return "under";
  if (r.ratioCi[1] < 1) return "over";
  return null;
}

const fmtR = (x: number | null) => (x === null ? "n/a" : x.toFixed(2));
const fmtCi = (ci: Ci | null) => (ci ? `${ci[0].toFixed(2)}–${ci[1].toFixed(2)}` : "no interval");
const fmtPct = (x: number) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
const int = (x: number) => Math.round(x).toLocaleString("en-US");

function viewParts(b: Backtest) {
  const tiers: { tier: Tier; m: Record<BacktestSource, BacktestSeries> | undefined }[] = [
    { tier: "core", m: b.series },
    { tier: "second", m: b.secondTier },
  ];
  const all = tiers.flatMap(({ tier, m }) => BACKTEST_SOURCES.flatMap((source) => (m?.[source] && m[source].event.all.n > 0 ? [{ tier, source, s: m[source] }] : [])));

  const symbols = new Set<string>();
  for (const x of all) for (const sym of x.s.symbols) symbols.add(sym);

  const totals = {
    eventQuotes: all.reduce((a, x) => a + x.s.event.all.n, 0),
    quietQuotes: all.reduce((a, x) => a + x.s.quiet.all.n, 0),
    eventWindows: all.reduce((a, x) => a + x.s.windows.event, 0),
    quietWindows: all.reduce((a, x) => a + x.s.windows.quiet, 0),
    releases: b.releasesScored ?? 0,
    markets: symbols.size,
    kinds: [...BACKTEST_KINDS, ...SECOND_TIER].filter((k) => all.some((x) => (x.s.byKindReleases[k] ?? 0) > 0)).length,
    from: minIso(all.map((x) => x.s.span?.from)),
    to: maxIso(all.map((x) => x.s.span?.to)),
    hits: all.reduce((a, x) => a + x.s.event.all.hits, 0),
    model: b.model.version,
    dataThrough: b.dataThrough ?? null,
  };

  /** The headline, per source: the kinds the live receipts score. */
  const headline = BACKTEST_SOURCES.filter((src) => b.series[src]?.event.all.n).map((source) => {
    const s = b.series[source];
    const e = s.event.all;
    return {
      source,
      label: s.label,
      markets: s.symbols.length,
      releases: s.releases,
      span: s.span,
      n: e.n,
      hits: e.hits,
      expected: e.expectedHits,
      ratio: ratio(e),
      ratioCi: e.ratioCi,
      brier: e.brier,
      brierCi: e.brierCi,
      logLoss: e.logLoss,
      informative: { n: s.event.informative.n, hits: s.event.informative.hits, expected: s.event.informative.expectedHits, ratioCi: s.event.informative.ratioCi },
      quiet: { n: s.quiet.all.n, hits: s.quiet.all.hits, expected: s.quiet.all.expectedHits, ratioCi: s.quiet.all.ratioCi },
    };
  });

  /** Reliability points per source (headline kinds), with intervals and counts. */
  const reliability = BACKTEST_SOURCES.filter((src) => b.series[src]?.event.all.n).map((source) => ({
    source,
    points: (b.series[source].reliability ?? b.series[source].event.all.buckets).filter((x: BacktestBucket) => x.n > 0),
  }));

  /** Brier and log loss against naive forecasts, per source and tier. */
  const baselines = all.flatMap(({ tier, source, s }) =>
    s.baselines
      ? (["leverage", "climatology", "noJump"] as const).map((k) => {
          const c: BaselineComparison = s.baselines![k];
          return { tier, source, key: k, n: c.n, model: c.model, baseline: c.baseline, brierSkill: c.brierSkill, brierDiffCi: c.brierDiffCi, logLossDiffCi: c.logLossDiffCi };
        })
      : [],
  );

  const kinds: (RatioRow & { tier: Tier; kind: BacktestKind; quiet: RatioRow | null })[] = all.flatMap(({ tier, source, s }) =>
    (tier === "core" ? BACKTEST_KINDS : SECOND_TIER).flatMap((k) => {
      const x = s.byKind[k];
      if (!x || !x.n) return [];
      return [{ ...row(`${source}-${k}`, label(k), source, x), tier, kind: k, quiet: x.quiet ? row(`${source}-${k}-q`, `${label(k)} quiet`, source, x.quiet) : null }];
    }),
  );

  const samples = BACKTEST_SOURCES.flatMap((source) => {
    const s = b.series[source];
    if (!s?.bySample) return [];
    return BACKTEST_SAMPLES.flatMap((k) => (s.bySample![k].event.n ? [row(`${source}-${k}`, SAMPLE_LABEL[k].label, source, s.bySample![k].event, SAMPLE_LABEL[k].sub)] : []));
  });

  const years = BACKTEST_SOURCES.flatMap((source) => {
    const s = b.series[source];
    if (!s?.byYear) return [];
    return Object.entries(s.byYear).flatMap(([y, v]) => (v.event.n ? [{ ...row(`${source}-${y}`, y, source, v.event), quiet: row(`${source}-${y}-q`, `${y} quiet`, source, v.quiet) }] : []));
  });

  const leverage = BACKTEST_SOURCES.flatMap((source) =>
    (b.series[source]?.byLeverage ?? []).map((l) => ({ source, leverage: l.leverage, n: l.n, hits: l.hits, meanP: l.meanP, hitRate: l.hitRate, ci: l.ci, releases: l.clusters, markets: l.symbols ?? null })),
  );

  const markets = BACKTEST_SOURCES.flatMap((source) => {
    const s = b.series[source];
    if (!s) return [];
    return Object.entries(s.bySymbol)
      .map(([sym, x]) => ({
        ...row(`${source}-${sym}`, sym, source, x),
        symbol: sym,
        maxLeverage: x.maxLeverage ?? null,
        from: x.from ?? null,
        informative: x.informative ?? null,
        quiet: x.quiet ? row(`${source}-${sym}-q`, `${sym} quiet`, source, x.quiet) : null,
      }))
      .sort((a, c) => (c.informative?.n ?? 0) - (a.informative?.n ?? 0) || c.n - a.n || a.symbol.localeCompare(c.symbol));
  });

  const recent: RecentRelease[] = b.recent ?? [];
  const excluded = b.excludedByReason ?? null;

  return { totals, headline, reliability, baselines, kinds, samples, years, leverage, markets, recent, excluded };
}

export function calibrationView(b: Backtest = BACKTEST) {
  const parts = viewParts(b);
  return { ...parts, weak: weakSpots(b, parts), gaps: [...GAPS, marketsGap(b)] };
}

const minIso = (xs: (string | undefined)[]) => xs.filter((x): x is string => !!x).sort()[0] ?? null;
const maxIso = (xs: (string | undefined)[]) => xs.filter((x): x is string => !!x).sort().at(-1) ?? null;

type Parts = Pick<ReturnType<typeof viewParts>, "headline" | "kinds" | "samples" | "markets" | "leverage" | "baselines">;

/**
 * Where the model is weak, read off the data: each spot appears only when the
 * numbers show it, and quotes them.
 */
export function weakSpots(b: Backtest, v: Parts): WeakSpot[] {
  const out: WeakSpot[] = [];
  const ref = v.headline.find((h) => h.source === "reference");
  const px = v.headline.find((h) => h.source === "phoenix");

  // Quiet hours.
  const quietLines = [ref, px].flatMap((h) => {
    if (!h || !h.quiet.expected) return [];
    const r = h.quiet.hits / h.quiet.expected;
    return r > 1.25 ? [`${SOURCE_SHORT[h.source]}: ${int(h.quiet.hits)} touched against ${h.quiet.expected.toFixed(1)} expected (${fmtR(r)}×, 95% ${fmtCi(h.quiet.ratioCi)})`] : [];
  });
  if (quietLines.length)
    out.push({
      key: "quiet",
      title: "Quiet hours touch more often than modeled",
      body: `On the control windows with no release, the quiet model expects too few touches. ${quietLines.join("; ")}. A "×N a quiet day" multiple built on modeled quiet odds overstates how much the release adds.`,
    });

  // Out of sample.
  for (const s of v.samples.filter((r) => r.key.endsWith("pre-fit"))) {
    const off = offBeyondNoise(s);
    if (off || (s.ratio !== null && Math.abs(Math.log(s.ratio)) > Math.log(1.25)))
      out.push({
        key: `oos-${s.source}`,
        title: s.ratio !== null && s.ratio > 1 ? "It understated releases before it was fitted" : "It overstated releases before it was fitted",
        body: `On ${SOURCE_SHORT[s.source]}, Jan 2023 – Nov 2024, which neither the jump fit nor the touch factor saw: ${int(s.hits)} touched against ${s.expected.toFixed(1)} expected (${fmtR(s.ratio)}×, 95% ${fmtCi(s.ratioCi)}, ${s.releases} releases). Jump sizes fitted on 2026 do not carry cleanly to earlier years.`,
      });
  }

  // Kinds.
  for (const k of v.kinds) {
    const off = offBeyondNoise(k);
    if (!off || k.expected < 3) continue;
    out.push({
      key: `kind-${k.source}-${k.kind}`,
      title: `${k.label}: ${off === "under" ? "understated" : "overstated"} on ${SOURCE_SHORT[k.source]}`,
      body:
        `${int(k.hits)} touched against ${k.expected.toFixed(1)} expected (${fmtR(k.ratio)}×, 95% ${fmtCi(k.ratioCi)}) over ${k.releases} releases${k.tier === "second" ? ", quoted with the engine's prior jump (no fit)" : ""}.` +
        (k.quiet && k.quiet.ratio !== null && k.quiet.ratio > 1.5 && k.quiet.hits > 0 && k.quiet.expected > 0
          ? ` Its quiet control, the same clock a week earlier with no release, ran ${fmtR(k.quiet.ratio)}× too (${int(k.quiet.hits)} against ${k.quiet.expected.toFixed(1)}, 95% ${fmtCi(k.quiet.ratioCi)}). Against that hour, release windows touched ${(k.hits / k.quiet.hits).toFixed(1)}× as often and the model expected ${(k.expected / k.quiet.expected).toFixed(1)}×${Math.abs(Math.log(k.hits / k.quiet.hits / (k.expected / k.quiet.expected))) < Math.log(1.25) ? ": the miss is mostly the hour's ordinary volatility, which a flat daily vol does not carry, more than the release jump" : ""}.`
          : ""),
    });
  }

  // Markets beyond noise, with enough expected touches to say so.
  const mk = v.markets.filter((m) => m.expected >= 3 && offBeyondNoise(m));
  const under = mk.filter((m) => offBeyondNoise(m) === "under").sort((a, c) => (c.ratio ?? 0) - (a.ratio ?? 0));
  const over = mk.filter((m) => offBeyondNoise(m) === "over").sort((a, c) => (a.ratio ?? 0) - (c.ratio ?? 0));
  const list = (xs: typeof mk) =>
    xs
      .slice(0, 8)
      .map((m) => `${m.symbol} (${SOURCE_SHORT[m.source]}, ${int(m.hits)} touched against ${m.expected.toFixed(1)})`)
      .join(", ") + (xs.length > 8 ? `, and ${xs.length - 8} more` : "");
  const configVol = under.filter((m) => m.source === "reference" && (m.symbol === "SOL" || m.symbol === "BTC")).map((m) => m.symbol);
  if (under.length)
    out.push({
      key: "markets-under",
      title: `${under.length} market${under.length > 1 ? "s" : ""} touched more than quoted`,
      body:
        `Beyond noise (interval above 1): ${list(under)}.` +
        (configVol.length
          ? ` ${configVol.join(" and ")} ${configVol.length > 1 ? "are" : "is"} quoted at the engine's fixed config vol (SOL ${Math.round(SOL_VOL * 100)}%, BTC ${Math.round(BTC_VOL * 100)}%), what it falls back to without a live estimate; every other market at its realized 30-day vol before each window. Live quotes use Phoenix's own recent marks instead.`
          : ""),
    });
  if (over.length) out.push({ key: "markets-over", title: `${over.length} market${over.length > 1 ? "s" : ""} touched less than quoted`, body: `Beyond noise (interval below 1): ${list(over)}.` });

  // Leverage tiers whose touched share's interval misses the mean quote.
  const lev = v.leverage.filter((l) => l.ci && l.n >= 50 && l.meanP * l.n >= 5 && (l.ci[0] > l.meanP || l.ci[1] < l.meanP));
  if (lev.length)
    out.push({
      key: "leverage",
      title: "Some leverage tiers miss their quote",
      body: lev
        .slice(0, 6)
        .map((l) => `${l.leverage}x on ${SOURCE_SHORT[l.source]}: quoted ${fmtPct(l.meanP)}, touched ${fmtPct(l.hitRate)} (95% ${fmtPct(l.ci![0])}–${fmtPct(l.ci![1])}, n=${int(l.n)})`)
        .join("; ") + ".",
    });

  // A per-market lookup table, built in hindsight, scores about as well.
  const signed = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(5)}`;
  const ties = v.baselines.filter((x) => x.tier === "core" && x.key === "leverage" && x.brierDiffCi && x.brierDiffCi[1] >= 0);
  if (ties.length)
    out.push({
      key: "lookup",
      title: "Not clearly better than a hindsight lookup table",
      body: `Forecasting each quote with the share touched at the same market and leverage in every other release scores about as well on Brier: ${ties
        .map((c) => `${SOURCE_SHORT[c.source]} ${c.baseline.brier.toFixed(4)} against the model's ${c.model.brier.toFixed(4)} (difference ${signed(c.model.brier - c.baseline.brier)}, 95% ${signed(c.brierDiffCi![0])} to ${signed(c.brierDiffCi![1])})`)
        .join("; ")}. That table is built from later releases too, so no live forecaster could have used it, but the model does not clearly beat it. It does beat the base rate and its own no-jump quote.`,
    });

  // Easy quotes dominate Brier.
  if (ref) {
    const easy = b.series.reference.event.all.buckets.find((x) => x.lo === 0);
    if (easy && easy.n / ref.n > 0.5)
      out.push({
        key: "brier",
        title: "Brier is flattered by easy quotes",
        body: `${fmtPct(easy.n / ref.n)} of the Binance release-window quotes are under 1% (low leverage, far from liquidation), and almost none were touched. They pull the Brier score down whatever the model does above 1%: judge it by touched against expected, the buckets and the leverage baseline.`,
      });
  }

  // Phoenix's sample.
  if (px) {
    const thin = v.markets.filter((m) => m.source === "phoenix" && m.releases < 15).map((m) => m.symbol);
    out.push({
      key: "phoenix-thin",
      title: "Phoenix's own history is short",
      body: `The mark that liquidates has ${px.releases} scored releases since Phoenix listed in November 2025${thin.length ? `, and ${thin.join(", ")} have fewer than 15 each` : ""}. Binance spot covers every release since January 2023 but wicks wider than an index mark, so it touches a little more often than the mark would.`,
    });
  }
  return out;
}

export type CalibrationView = ReturnType<typeof calibrationView>;
