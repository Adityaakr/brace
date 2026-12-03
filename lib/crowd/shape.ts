/**
 * Source-independent helpers: renormalising exclusive outcomes and writing
 * the one-line headline every crowd card leads with.
 */
import type { CrowdOutcome } from "./types";

/** "95%", ">99%", "<1%". */
export const pct = (p: number) => (p >= 0.995 ? ">99%" : p < 0.005 ? "<1%" : `${Math.round(p * 100)}%`);

/** Scale exclusive outcomes so they sum to one (a book's mids sum to ~1.01). */
export function renormalise<T extends { prob: number }>(outcomes: T[]): T[] {
  const total = outcomes.reduce((a, o) => a + Math.max(0, o.prob), 0);
  if (total <= 0) return outcomes;
  return outcomes.map((o) => ({ ...o, prob: Math.max(0, o.prob) / total }));
}

/** "25 bps increase 95%". */
export function categoricalHeadline(outcomes: CrowdOutcome[]): string {
  if (!outcomes.length) return "No open outcomes";
  const top = outcomes.reduce((a, b) => (b.prob > a.prob ? b : a), outcomes[0]);
  return `${top.label} ${pct(top.prob)}`;
}

/**
 * Buckets of a released number, in ascending order: the most likely bucket,
 * and the median bucket when it differs ("Most likely 3.7% (44%)").
 */
export function bucketsHeadline(outcomes: CrowdOutcome[]): string {
  if (!outcomes.length) return "No open outcomes";
  const top = outcomes.reduce((a, b) => (b.prob > a.prob ? b : a), outcomes[0]);
  const median = medianBucket(outcomes);
  const head = `Most likely ${top.label} (${pct(top.prob)})`;
  return median && median !== top.label ? `${head}, median ${median}` : head;
}

/** Label of the bucket where cumulative probability crosses one half. */
export function medianBucket(outcomes: CrowdOutcome[]): string | null {
  let run = 0;
  for (const o of outcomes) {
    run += o.prob;
    if (run >= 0.5) return o.label;
  }
  return null;
}

/**
 * Touch ladders: the nearest live strike each way whose odds are still
 * informative (below 95%): "↓ $60 33% · ↑ $80 7%".
 */
export function touchHeadline(outcomes: CrowdOutcome[]): string {
  const live = outcomes.filter((o) => !o.settled && o.prob < 0.95);
  const pick = (dir: "up" | "down") =>
    live
      .filter((o) => o.direction === dir)
      .sort((a, b) => (dir === "down" ? b.strike! - a.strike! : a.strike! - b.strike!))[0];
  const parts = [pick("down"), pick("up")].filter((o): o is CrowdOutcome => !!o).map((o) => `${o.label} ${pct(o.prob)}`);
  return parts.length ? parts.join(" · ") : "Every strike settled";
}
