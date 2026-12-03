/**
 * "How it usually moves": measured reactions of BTC, ETH and SOL to past
 * releases (scripts/reactions.mts, Binance 1-minute klines). Real data, not
 * model output: the event page shows the last eight prints as bars, the
 * median against a quiet hour, and one plain sentence.
 *
 * Caveat shown with every use: Binance spot, not Phoenix marks; equity and FX
 * reactions are not in this study.
 */
import data from "./reactions.json";

export type ReactionKind = "cpi" | "jobs" | "fomc" | "ppi" | "pce";
export const REACTION_ASSETS = ["BTC", "ETH", "SOL"] as const;
export type ReactionAsset = (typeof REACTION_ASSETS)[number];

export interface ReactionPrint {
  /** Release time, ISO UTC. */
  at: string;
  /** Largest move either way in the hour after the release, fraction. */
  excursion: number;
  /** Signed move from the release to +60 min. */
  close: number;
  /** Signed move from the release to +5 min (the release jump). */
  move5: number;
}

export interface ReactionStats {
  kind: ReactionKind;
  asset: ReactionAsset;
  label: string;
  n: number;
  /** Hour-excursion distribution across prints. */
  median: number;
  p75: number;
  max: number;
  shareAbove14: number;
  shareAbove21: number;
  /** Median excursion of the same clock hour a week earlier. */
  quietMedian: number;
  /** median / quietMedian. */
  ratio: number;
  /** Extra 5-minute jump SD over a quiet 5 minutes (model input). */
  jumpSd: number;
  /** Oldest first. */
  prints: ReactionPrint[];
}

type RawAsset = Omit<ReactionStats, "kind" | "asset" | "label">;
interface Raw {
  asOf: string;
  source: string;
  events: Record<string, { label: string; assets: Record<string, RawAsset> }>;
}
const RAW = data as Raw;

/** When the study ran and where its data came from (for the footnote). */
export const REACTIONS_META = { asOf: RAW.asOf, source: RAW.source, windowMinutes: 60, quietOffsetDays: 7 };

/** Calendar / slate kinds → study kinds ("fomc-presser" reads as the decision). */
const KIND_ALIAS: Record<string, ReactionKind> = { cpi: "cpi", jobs: "jobs", fomc: "fomc", "fomc-presser": "fomc", ppi: "ppi", pce: "pce" };

/** Phoenix symbols that are these assets. */
const ASSET_ALIAS: Record<string, ReactionAsset> = { BTC: "BTC", ETH: "ETH", SOL: "SOL", "BTC-PERP": "BTC", "ETH-PERP": "ETH", "SOL-PERP": "SOL" };

export function reaction(kind: string, asset: string): ReactionStats | null {
  const k = KIND_ALIAS[kind];
  const a = ASSET_ALIAS[asset.toUpperCase()];
  const ev = k ? RAW.events[k] : undefined;
  const st = ev && a ? ev.assets[a] : undefined;
  return st && k && a ? { kind: k, asset: a, label: ev!.label, ...st } : null;
}

/** The last `n` prints, oldest first (for the bar strip). */
export function lastPrints(kind: string, asset: string, n = 8): ReactionPrint[] {
  return reaction(kind, asset)?.prints.slice(-n) ?? [];
}

const NOUN: Record<ReactionKind, string> = { cpi: "CPI prints", jobs: "jobs reports", fomc: "Fed decisions", ppi: "PPI prints", pce: "PCE releases" };
const p1 = (x: number) => `${(x * 100).toFixed(x < 0.01 ? 2 : 1)}%`;

/** "In the hour after the last 22 CPI prints, SOL swung a median 2.1%, against 0.85% in a quiet hour." */
export function reactionSentence(kind: string, asset: string): string | null {
  const r = reaction(kind, asset);
  if (!r) return null;
  return `In the hour after the last ${r.n} ${NOUN[r.kind]}, ${r.asset} swung a median ${p1(r.median)}, against ${p1(r.quietMedian)} in a quiet hour.`;
}

/**
 * How much more an asset moves than BTC on a release: the ratio of median
 * hour excursions. Pooled Jan 2025 – Nov 2026: SOL ≈ 2.0× on CPI, 2.2× on the
 * Fed, 1.7× on jobs; ETH ≈ 1.8×. 2026 alone is lower (SOL ~1.3–1.7×), which
 * is why the model keeps 1.5× (docs/MODEL.md).
 */
export function measuredBeta(asset: string, kinds: ReactionKind[] = ["cpi", "fomc", "jobs"]): number | null {
  const ratios = kinds
    .map((k) => {
      const a = reaction(k, asset);
      const b = reaction(k, "BTC");
      return a && b && b.median > 0 ? a.median / b.median : null;
    })
    .filter((x): x is number => x !== null)
    .sort((x, y) => x - y);
  if (!ratios.length) return null;
  const mid = Math.floor(ratios.length / 2);
  return ratios.length % 2 ? ratios[mid] : (ratios[mid - 1] + ratios[mid]) / 2;
}

/**
 * Per-event, per-asset multipliers versus BTC, from median hour excursions,
 * rounded to 0.05: the table config/models.ts reads (MEASURED_EVENT_BETA).
 */
export function eventBetaTable(): Record<ReactionKind, Record<ReactionAsset, number>> {
  const out = {} as Record<ReactionKind, Record<ReactionAsset, number>>;
  for (const k of Object.keys(RAW.events) as ReactionKind[]) {
    const btc = RAW.events[k].assets.BTC.median;
    out[k] = Object.fromEntries(REACTION_ASSETS.map((a) => [a, Math.round((RAW.events[k].assets[a].median / btc) * 20) / 20])) as Record<ReactionAsset, number>;
  }
  return out;
}
