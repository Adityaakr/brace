/**
 * Past Fed decisions, to replay a decision hedge: which bracket each FOMC
 * meeting the backtest replays actually landed in.
 *
 * Source: the Federal Reserve's own table of target-range changes,
 * federalreserve.gov/monetarypolicy/openmarket.htm, read on Dec 8, 2026
 * ("Last Update: September 16, 2026"). Every change since January 2023 is
 * listed below with its effective date (the day after the statement); a
 * meeting with no row there left the range unchanged. Meeting dates are those
 * of lib/backtest/releases.ts (fomccalendars.htm).
 */
import { hawkishRank } from "@/lib/world/parse";

export const FED_SOURCE = { url: "https://www.federalreserve.gov/monetarypolicy/openmarket.htm", readOn: "2026-12-08", lastUpdate: "2026-09-16" };

/** Target-range changes, effective date → basis points (+ hike, − cut). */
export const FED_CHANGES: [effective: string, bps: number][] = [
  ["2023-02-02", 25],
  ["2023-03-23", 25],
  ["2023-05-04", 25],
  ["2023-07-27", 25],
  ["2024-09-19", -50],
  ["2024-11-08", -25],
  ["2024-12-19", -25],
  ["2025-09-18", -25],
  ["2025-10-30", -25],
  ["2025-12-11", -25],
  ["2026-09-17", 25],
];

/** The table covers decisions from here up to its read date. */
const COVERED_FROM = Date.UTC(2023, 0, 1);
const COVERED_TO = Date.UTC(2026, 11, 8);
const DAY = 86_400_000;

/**
 * The change a Fed decision announced at `at` (epoch ms), in bps: the change
 * whose effective date falls on the statement's day or the next two; 0 when
 * none does. Null outside the table's span.
 */
export function fedChangeAt(at: number): number | null {
  if (at < COVERED_FROM || at > COVERED_TO) return null;
  const day = Math.floor(at / DAY) * DAY;
  for (const [d, bps] of FED_CHANGES) {
    const t = Date.parse(`${d}T00:00:00Z`);
    if (t >= day && t <= day + 2 * DAY) return bps;
  }
  return 0;
}

/**
 * Whether a decision of `bps` lands in the bracket World labels `label`
 * ("50+ bps increase", "25 bps decrease", "No change", or the ticket's
 * outcome sentence around one of them). A "+" bracket takes that size or
 * more in its direction; the others take exactly their size. Null for a
 * label that names no decision.
 */
export function bracketLands(label: string, bps: number): boolean | null {
  // The ticket's outcome is a sentence with the bracket in curly quotes.
  const bracket = /“([^”]+)”/.exec(label)?.[1] ?? label;
  if (!/\b(cut|decrease|lower|hike|increase|raise|hold|no change|maintain|unchanged|pause)/i.test(bracket)) return null;
  const r = hawkishRank(bracket);
  const size = Math.floor(Math.abs(r));
  const atLeast = Math.abs(r) % 1 !== 0;
  if (r === 0) return bps === 0;
  const dir = Math.sign(r);
  if (Math.sign(bps) !== dir) return false;
  return atLeast ? Math.abs(bps) >= size : Math.abs(bps) === size;
}
