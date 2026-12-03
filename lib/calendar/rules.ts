/**
 * Recurring rows generated from fixed rules, so the calendar never runs dry:
 *
 *  - EIA weekly petroleum status: Wednesdays 10:30 ET, except holiday weeks,
 *    which move to Thursday 12:00 ET (exceptions copied from eia.gov's
 *    schedule page on 2026-12-03).
 *  - US initial jobless claims: Thursdays 8:30 ET; when Thursday is a holiday
 *    or Christmas Eve the release moves to Wednesday (DOL practice).
 */
import { easternTime as et } from "@/lib/events/slate";
import type { CalendarRow } from "./types";

/** EIA holiday-week releases: the Wednesday it replaces → the alternate Thursday 12:00 ET. */
const EIA_EXCEPTIONS: Record<string, string> = {
  "2027-01-20": "2027-01-21",
  "2027-02-17": "2027-02-18",
  "2027-06-02": "2027-06-03",
  "2027-07-07": "2027-07-08",
  "2027-09-08": "2027-09-09",
  "2027-10-13": "2027-10-14",
  "2028-01-19": "2028-01-20",
};

/** Thursdays whose claims release moves to the Wednesday before. */
function claimsShift(y: number, mo: number, d: number): boolean {
  if (mo === 12 && (d === 24 || d === 25)) return true;
  if (mo === 1 && d === 1) return true;
  if (mo === 7 && d === 4) return true;
  // Thanksgiving: fourth Thursday of November.
  if (mo === 11 && d >= 22 && d <= 28) return true;
  return false;
}

const iso = (y: number, mo: number, d: number) => `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** Calendar days in [from, to], as UTC dates (ET dates match at the hours used). */
function* days(from: number, to: number): Generator<{ y: number; mo: number; d: number; dow: number }> {
  const start = new Date(from);
  let t = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  for (; t <= to; t += 86_400_000) {
    const x = new Date(t);
    yield { y: x.getUTCFullYear(), mo: x.getUTCMonth() + 1, d: x.getUTCDate(), dow: x.getUTCDay() };
  }
}

export function eiaRows(from: number, to: number): CalendarRow[] {
  const out: CalendarRow[] = [];
  for (const { y, mo, d, dow } of days(from - 2 * 86_400_000, to)) {
    if (dow !== 3) continue;
    const alt = EIA_EXCEPTIONS[iso(y, mo, d)];
    const [ay, am, ad] = alt ? alt.split("-").map(Number) : [y, mo, d];
    const at = alt ? et(ay, am, ad, 12, 0) : et(y, mo, d, 10, 30);
    if (at < from || at > to) continue;
    out.push({
      id: `eia-${iso(ay, am, ad)}`,
      kind: "eia",
      category: "commodities",
      title: "EIA crude oil inventories",
      short: "EIA crude",
      at,
      timeKnown: true,
      impact: "low",
      moves: { classes: [], symbols: ["WTIOIL"] },
      source: { name: "EIA", url: "https://www.eia.gov/petroleum/supply/weekly/schedule.php" },
      verified: "rule",
      ...(alt ? { note: "Holiday week: moved to Thursday noon ET." } : {}),
    });
  }
  return out;
}

export function claimsRows(from: number, to: number): CalendarRow[] {
  const out: CalendarRow[] = [];
  for (const { y, mo, d, dow } of days(from - 2 * 86_400_000, to + 2 * 86_400_000)) {
    if (dow !== 4) continue;
    const shift = claimsShift(y, mo, d);
    const rd = new Date(Date.UTC(y, mo - 1, d - (shift ? 1 : 0)));
    const [ry, rm, rdd] = [rd.getUTCFullYear(), rd.getUTCMonth() + 1, rd.getUTCDate()];
    const at = et(ry, rm, rdd, 8, 30);
    if (at < from || at > to) continue;
    out.push({
      id: `claims-${iso(ry, rm, rdd)}`,
      kind: "claims",
      category: "jobs-growth",
      title: "US initial jobless claims",
      short: "Claims",
      at,
      timeKnown: true,
      impact: "low",
      moves: { classes: ["equities", "fx"], symbols: [] },
      source: { name: "US Department of Labor", url: "https://www.dol.gov/ui/data.pdf" },
      verified: "rule",
      ...(shift ? { note: "Holiday week: out on Wednesday." } : {}),
    });
  }
  return out;
}
