/**
 * The market calendar: every scheduled thing that can move a Phoenix market,
 * not only the US macro prints the liq-odds slate models (lib/events).
 *
 * A row says what happens, when (UTC epoch ms), how much it tends to matter,
 * which Phoenix markets it moves, and where the date was checked.
 */
import type { AssetClass } from "@/lib/types";

/** Calendar-tab filters, in display order. */
export type CalendarCategory =
  | "rates"
  | "inflation"
  | "jobs-growth"
  | "supply"
  | "earnings"
  | "crypto"
  | "hours"
  | "commodities"
  | "politics"
  | "sports";

export const CATEGORY_LABEL: Record<CalendarCategory, string> = {
  rates: "Rates & central banks",
  inflation: "Inflation",
  "jobs-growth": "Jobs & growth",
  supply: "Treasury supply",
  earnings: "Earnings",
  crypto: "Crypto: unlocks & expiries",
  hours: "Market hours",
  commodities: "Commodities",
  politics: "Politics",
  sports: "Sports",
};

export const CATEGORY_ORDER: CalendarCategory[] = ["rates", "inflation", "jobs-growth", "supply", "earnings", "crypto", "hours", "commodities", "politics", "sports"];

/** Fine-grained kind; `CalendarRow.modelKind` maps it onto the odds engine's EventKind. */
export type CalendarKind =
  | "fomc"
  | "fomc-minutes"
  | "boc"
  | "snb"
  | "ecb"
  | "boe"
  | "boj"
  | "cpi"
  | "ppi"
  | "pce"
  | "import-prices"
  | "jobs"
  | "claims"
  | "jolts"
  | "sentiment"
  | "ism"
  | "retail-sales"
  | "industrial-production"
  | "gdp"
  | "trade"
  | "auction"
  | "eia"
  | "earnings"
  | "unlock"
  | "lockup"
  | "expiry"
  | "hours"
  | "politics"
  | "sports";

/**
 * How much the row tends to move the markets it names.
 *  - high: a release-minute jump the odds engine models (CPI, Fed, jobs, a
 *    central bank for its currency, earnings for the stock)
 *  - medium: moves its own market or a class on surprise (PPI, retail sales, unlocks)
 *  - low: worth knowing (auctions, claims, session changes)
 */
export type Impact = "high" | "medium" | "low";

/**
 * How the date was checked.
 *  - official: the publisher's own calendar or API, fetched
 *  - data: a public dataset (DefiLlama, Deribit, ESPN), fetched
 *  - secondary: a reliable secondary source or the publisher's usual time
 *  - rule: generated from a fixed rule (EIA Wednesdays, weekly claims)
 */
export type Verification = "official" | "data" | "secondary" | "rule";

export interface CalendarRow {
  /** URL-safe id; equals the lib/events id when the row is on the liq-odds slate. */
  id: string;
  kind: CalendarKind;
  category: CalendarCategory;
  title: string;
  /** Compact label for chips: "BoE", "CPI", "PUMP unlock". */
  short: string;
  /** Start, epoch ms UTC. For all-day rows: the session open it affects. */
  at: number;
  /** End of a multi-day row (NFL week), epoch ms. */
  endAt?: number;
  /** False when only the date is known; show "all day" or "~" rather than a clock time. */
  timeKnown: boolean;
  impact: Impact;
  /** What it moves: whole asset classes, and/or specific Phoenix symbols. */
  moves: { classes: AssetClass[]; symbols: string[] };
  source: { name: string; url: string };
  verified: Verification;
  /** One line of context: size of an unlock, what is priced, a correction. */
  note?: string;
  /** Market consensus and prior print (Forex Factory overlay, this week only). */
  consensus?: string;
  prior?: string;
  /** lib/crowd catalog key for the crowd's odds on this row. */
  crowdKey?: string;
  /** lib/events EventDef id when the liq-odds engine has a page for this row. */
  eventId?: string;
}

export interface CalendarQuery {
  /** Epoch ms, inclusive. */
  from?: number;
  /** Epoch ms, inclusive. */
  to?: number;
  categories?: CalendarCategory[];
  /** Only rows that move one of these Phoenix symbols (directly or through its class). */
  symbols?: string[];
  minImpact?: Impact;
}
