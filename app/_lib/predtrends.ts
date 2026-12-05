/**
 * The moving parts of the Predictions page: each question's 24 h change and
 * its week as a sparkline, and the lead question's odds chart. Only
 * Polymarket keeps price history, so questions led by another venue carry
 * none (the page says so rather than inventing a line).
 *
 * Every history read is `crowdHistory`: `use cache` per outcome token for
 * five minutes across visitors, so a busy page costs Polymarket about one
 * read per question per five minutes. A cold page fans out at most six reads
 * at a time and waits at most `budgetMs`: the questions still loading render
 * without a trend this once, and the next view has them from the cache.
 */
import { mapLimit } from "@/lib/markets/http";
import type { PricePoint } from "@/lib/crowd/polymarket";
import { crowdHistory, type CrowdSeries } from "./crowd";
import { dayChange, thin } from "./eventinsight";
import type { PredCard } from "./predictions";

export interface Trend {
  /** The favourite's change over a day, probability points as a fraction; null without a day of history. */
  change24h: number | null;
  /** Its price over the last week, oldest first, at most 28 points. */
  spark: number[];
}

/** One question's trend from its history. Pure. */
export function trendOf(points: PricePoint[]): Trend | null {
  if (points.length < 2) return null;
  return { change24h: dayChange(points), spark: thin(points, 28) };
}

/** Resolves to what finished within `ms`; the rest keep running and warm the cache. */
async function within<T>(ms: number, work: Promise<unknown>, partial: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work.catch(() => undefined), new Promise((r) => (timer = setTimeout(r, ms)))]);
  clearTimeout(timer);
  return partial();
}

/** Trends for every card with a history token, keyed by card id. */
export async function questionTrends(cards: PredCard[], budgetMs = 2500): Promise<Record<string, Trend>> {
  const out: Record<string, Trend> = {};
  const todo = cards.filter((c) => c.historyRef);
  const work = mapLimit(todo, 6, async (c) => {
    const t = trendOf(await crowdHistory(c.historyRef!));
    if (t) out[c.id] = t;
  });
  return within(budgetMs, work, () => ({ ...out }));
}

/** One card's trend, within the same budget. */
export async function cardTrend(card: PredCard, budgetMs = 2500): Promise<Trend | null> {
  if (!card.historyRef) return null;
  let t: Trend | null = null;
  const work = crowdHistory(card.historyRef).then((pts) => (t = trendOf(pts)));
  return within(budgetMs, work, () => t);
}

/** The lead card's top outcomes (at most three) with their week, for the odds chart. */
export async function leadSeries(card: PredCard, budgetMs = 2500): Promise<CrowdSeries[]> {
  // Same pick as the lead card's colour keys (Featured's chartOutcomes).
  const outs = [...card.outcomes]
    .filter((o) => o.ref)
    .sort((a, b) => b.prob - a.prob)
    .slice(0, 3);
  if (!outs.length) return [];
  const pts: PricePoint[][] = outs.map(() => []);
  const work = Promise.all(outs.map(async (o, i) => (pts[i] = await crowdHistory(o.ref!))));
  return within(budgetMs, work, () => outs.map((o, i) => ({ label: o.label, prob: o.prob, points: pts[i]! })));
}
