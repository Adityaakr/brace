/**
 * Corrections to Phoenix's `metadata.earningsDatesV2`, applied wherever Brace
 * builds earnings rows (the liq-odds slate and the market calendar).
 *
 * An override replaces the Phoenix date for the same report when the two are
 * within `WINDOW_DAYS` of each other, so a stale Phoenix date for this
 * quarter is fixed and next quarter's date (months away) is left alone.
 * Each entry names the company's own announcement. Remove an entry once
 * Phoenix's metadata agrees.
 */
export interface EarningsOverride {
  date: string;
  time: "bmo" | "amc";
  source: { name: string; url: string };
  /** What Phoenix says, for the note shown on the row. */
  phoenixSaid: string;
}

export const WINDOW_DAYS = 21;

export const EARNINGS_OVERRIDES: Record<string, EarningsOverride> = {
  // Micron's Nov 19 release: fiscal Q1 2027 results "December 17, 2026 … 2:30 p.m. Mountain time" (4:30pm ET call).
  // Phoenix's metadata says 2026-12-23 (checked 2026-12-03).
  MU: {
    date: "2026-12-17",
    time: "amc",
    source: { name: "Micron investor relations", url: "https://investors.micron.com/news-releases" },
    phoenixSaid: "2026-12-23",
  },
};

const day = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** One earnings date, with the source that set it when an override replaced Phoenix's. */
export interface EarningsDate {
  date: string;
  time?: string | null;
  override?: EarningsOverride;
}

/** Phoenix's dates for one symbol with any override applied (same report → corrected date). */
export function applyEarningsOverride(symbol: string, dates: readonly { date: string; time?: string | null }[]): EarningsDate[] {
  const o = EARNINGS_OVERRIDES[symbol];
  if (!o) return [...dates];
  return dates.map((d) => (Math.abs(day(d.date) - day(o.date)) <= WINDOW_DAYS * 86_400_000 ? { date: o.date, time: o.time, override: o } : d));
}
