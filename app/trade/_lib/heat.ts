/**
 * Small pure helpers for the event deck's heat table and its "what this
 * means" lines. Client-safe (no server imports), unit-tested in heat.test.ts.
 */

/** Two leverages are the same column when they round to the same tenth. */
export const sameLev = (a: number, b: number) => Math.abs(a - b) < 0.05;

/**
 * Leverage columns for the heat table under the selected event: the standard
 * steps under the market's max, the max itself, and always the ticket's own
 * leverage (so the reader's column is never missing), six columns at most.
 */
export function ladderSteps(max: number, lev: number): number[] {
  const base = [2, 5, 10, 20, 50].filter((l) => l < max);
  const steps = [...base.slice(-4), max];
  const cur = Math.round(Math.min(lev, max) * 10) / 10;
  if (cur >= 1 && !steps.some((s) => sameLev(s, cur))) {
    steps.push(cur);
    steps.sort((a, b) => a - b);
    // Six columns at most: drop the lowest standard step that is not the ticket's.
    if (steps.length > 6) steps.splice(steps.findIndex((s) => !sameLev(s, cur)), 1);
  }
  return steps;
}

/** "4.8×" for a multiple of the typical move; whole numbers from 10. */
export const times = (x: number) => `${x >= 10 ? Math.round(x) : x.toFixed(1)}×`;

/** A probability change in points: "+2.1 pts", "−12 pts", "±0.0 pts". */
export const ptsOf = (d: number) => `${d > 0 ? "+" : d < 0 ? "−" : "±"}${(Math.abs(d) * 100).toFixed(Math.abs(d) < 0.1 ? 1 : 0)} pts`;
