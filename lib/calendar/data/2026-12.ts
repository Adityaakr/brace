/**
 * December 2026, hand-checked. Every date below was fetched from its source
 * on 2026-12-03 (scratch evidence: firstmate data/brace-data/raw); times are
 * the publisher's own unless `verified` says "secondary".
 *
 *  - Fed, minutes: federalreserve.gov fomccalendars + December month page
 *  - BLS (jobs, CPI, PPI, import prices): bls.gov/schedule/news_release/bls.ics
 *  - BEA (trade, GDP, personal income & outlays/PCE): apps.bea.gov release_dates.json
 *  - ECB, BoE, BoJ: each bank's meeting calendar; BoC and SNB dates from the
 *    banks' schedules as listed by Polymarket/Kalshi, times are their usual ones
 *  - Treasury auctions: treasurydirect.gov TA_WS/securities/upcoming
 *  - EIA: eia.gov weekly schedule (no December exceptions: Wednesdays 10:30 ET)
 *  - Unlocks: defillama-datasets.llama.fi/emissions/{slug} (exact UTC times)
 *  - Deribit: public/get_instruments + get_book_summary_by_currency
 *  - NFL: site.api.espn.com scoreboard by season week
 *
 * Earnings rows are not listed here: they come live from Phoenix market
 * metadata with lib/events/earnings-overrides.ts applied (MU is Dec 17, not
 * Phoenix's Dec 23). Weekly claims and EIA rows come from rules (rules.ts).
 */
import { easternTime as et } from "@/lib/events/slate";
import type { AssetClass } from "@/lib/types";
import type { CalendarRow } from "../types";

const ALL: AssetClass[] = ["crypto", "equities", "commodities", "fx", "other"];
const RATES_PROXIES = ["TLT", "SPY", "QQQ"];
const FX = ["EURUSD", "GBPUSD", "USDJPY"];

const SRC = {
  fed: { name: "Federal Reserve", url: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm" },
  fedMonth: { name: "Federal Reserve", url: "https://www.federalreserve.gov/newsevents/2026-december.htm" },
  bls: { name: "BLS", url: "https://www.bls.gov/schedule/2026/12_sched.htm" },
  bea: { name: "BEA", url: "https://www.bea.gov/news/schedule" },
  census: { name: "Census Bureau", url: "https://www.census.gov/economic-indicators/calendar-listview.html" },
  g17: { name: "Federal Reserve G.17", url: "https://www.federalreserve.gov/releases/g17/release_dates.htm" },
  umich: { name: "University of Michigan", url: "https://www.sca.isr.umich.edu/" },
  ism: { name: "ISM", url: "https://www.ismworld.org/supply-management-news-and-reports/reports/rob-report-calendar/" },
  boc: { name: "Bank of Canada", url: "https://www.bankofcanada.ca/press/upcoming-events/" },
  snb: { name: "Swiss National Bank", url: "https://www.snb.ch/en/the-snb/mandates-goals/monetary-policy/decisions" },
  ecb: { name: "ECB", url: "https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html" },
  boe: { name: "Bank of England", url: "https://www.bankofengland.co.uk/monetary-policy/upcoming-mpc-dates" },
  boj: { name: "Bank of Japan", url: "https://www.boj.or.jp/en/mopo/mpmsche_minu/index.htm" },
  treasury: { name: "TreasuryDirect", url: "https://www.treasurydirect.gov/auctions/upcoming/" },
  deribit: { name: "Deribit", url: "https://www.deribit.com/statistics/BTC/options-open-interest" },
  espn: { name: "ESPN", url: "https://www.espn.com/nfl/schedule" },
  nyse: { name: "NYSE holidays & hours", url: "https://www.nyse.com/markets/hours-calendars" },
  polymarketShutdown: { name: "Polymarket", url: "https://polymarket.com/event/government-shutdown-by" },
  cfp: { name: "College Football Playoff", url: "https://collegefootballplayoff.com/sports/football/schedule" },
};
const llama = (slug: string) => ({ name: "DefiLlama unlocks", url: `https://defillama.com/unlocks/${slug}` });

export const DECEMBER_2026: CalendarRow[] = [
  // ---- Rates & central banks -------------------------------------------------
  { id: "fed-2026-12-09", kind: "fomc", category: "rates", title: "Fed decision", short: "Fed", at: et(2026, 12, 9, 14, 0), timeKnown: true, impact: "high", moves: { classes: ALL, symbols: [...RATES_PROXIES, ...FX] }, source: SRC.fed, verified: "official", note: "Statement 2:00pm ET, Powell's press conference 2:30pm. The crowd prices a 25 bp hike.", crowdKey: "fed", eventId: "fed-2026-12-09" },
  { id: "boc-2026-12-09", kind: "boc", category: "rates", title: "Bank of Canada decision", short: "BoC", at: et(2026, 12, 9, 9, 45), timeKnown: true, impact: "low", moves: { classes: ["fx"], symbols: [] }, source: SRC.boc, verified: "secondary", note: "No CAD pair on Phoenix; moves the dollar at the margin.", crowdKey: "boc" },
  { id: "snb-2026-12-10", kind: "snb", category: "rates", title: "Swiss National Bank decision", short: "SNB", at: et(2026, 12, 10, 3, 30), timeKnown: true, impact: "low", moves: { classes: [], symbols: ["EURUSD"] }, source: SRC.snb, verified: "secondary", crowdKey: "snb" },
  { id: "boe-2026-12-17", kind: "boe", category: "rates", title: "Bank of England decision", short: "BoE", at: et(2026, 12, 17, 7, 0), timeKnown: true, impact: "high", moves: { classes: [], symbols: ["GBPUSD"] }, source: SRC.boe, verified: "official", note: "The open question of the week: the crowd prices a hike at about 77%, a hold at 23%. GBPUSD is Phoenix's second-largest market.", crowdKey: "boe" },
  { id: "ecb-2026-12-17", kind: "ecb", category: "rates", title: "ECB decision", short: "ECB", at: et(2026, 12, 17, 8, 15), timeKnown: true, impact: "high", moves: { classes: [], symbols: ["EURUSD"] }, source: SRC.ecb, verified: "official", note: "Decision 14:15 CET, press conference 14:45 CET. Meeting Dec 16–17.", crowdKey: "ecb" },
  { id: "boj-2026-12-18", kind: "boj", category: "rates", title: "Bank of Japan decision", short: "BoJ", at: et(2026, 12, 17, 22, 0), timeKnown: false, impact: "high", moves: { classes: [], symbols: ["USDJPY"] }, source: SRC.boj, verified: "official", note: "Meeting Dec 17–18 JST; the statement has no fixed time and usually lands around noon Tokyo (about 10pm ET on the 17th). USDJPY is Phoenix's largest market.", crowdKey: "boj" },
  { id: "fomc-minutes-2026-12-30", kind: "fomc-minutes", category: "rates", title: "FOMC minutes (December meeting)", short: "Minutes", at: et(2026, 12, 30, 14, 0), timeKnown: true, impact: "medium", moves: { classes: ALL, symbols: RATES_PROXIES }, source: SRC.fedMonth, verified: "official" },

  // ---- Inflation ---------------------------------------------------------------
  { id: "cpi-2026-12-10", kind: "cpi", category: "inflation", title: "US CPI (November)", short: "CPI", at: et(2026, 12, 10, 8, 30), timeKnown: true, impact: "high", moves: { classes: ALL, symbols: [...RATES_PROXIES, ...FX] }, source: SRC.bls, verified: "official", note: "In the hour after the last 22 CPI prints SOL swung a median 2.1%, against 0.85% in a quiet hour.", crowdKey: "cpi", eventId: "cpi-2026-12-10" },
  { id: "ppi-2026-12-15", kind: "ppi", category: "inflation", title: "US PPI (November)", short: "PPI", at: et(2026, 12, 15, 8, 30), timeKnown: true, impact: "medium", moves: { classes: ALL, symbols: RATES_PROXIES }, source: SRC.bls, verified: "official" },
  { id: "import-prices-2026-12-17", kind: "import-prices", category: "inflation", title: "US import and export prices", short: "Import px", at: et(2026, 12, 17, 8, 30), timeKnown: true, impact: "low", moves: { classes: ["fx"], symbols: [] }, source: SRC.bls, verified: "official" },
  { id: "pce-2026-12-23", kind: "pce", category: "inflation", title: "US PCE and personal income (November)", short: "PCE", at: et(2026, 12, 23, 8, 30), timeKnown: true, impact: "high", moves: { classes: ALL, symbols: RATES_PROXIES }, source: SRC.bea, verified: "official", note: "The Fed's preferred inflation gauge; out at the same minute as GDP.", crowdKey: "core-pce" },

  // ---- Jobs & growth -------------------------------------------------------------
  { id: "jolts-2026-12-01", kind: "jolts", category: "jobs-growth", title: "JOLTS job openings", short: "JOLTS", at: et(2026, 12, 1, 10, 0), timeKnown: true, impact: "low", moves: { classes: ALL, symbols: [] }, source: SRC.bls, verified: "official" },
  { id: "ism-mfg-2026-12-01", kind: "ism", category: "jobs-growth", title: "ISM manufacturing PMI", short: "ISM mfg", at: et(2026, 12, 1, 10, 0), timeKnown: true, impact: "low", moves: { classes: ["equities", "commodities"], symbols: [] }, source: SRC.ism, verified: "secondary" },
  { id: "ism-services-2026-12-03", kind: "ism", category: "jobs-growth", title: "ISM services PMI", short: "ISM svcs", at: et(2026, 12, 3, 10, 0), timeKnown: true, impact: "low", moves: { classes: ["equities"], symbols: [] }, source: SRC.ism, verified: "secondary" },
  { id: "jobs-2026-12-04", kind: "jobs", category: "jobs-growth", title: "US jobs report (November)", short: "Jobs", at: et(2026, 12, 4, 8, 30), timeKnown: true, impact: "high", moves: { classes: ALL, symbols: [...RATES_PROXIES, ...FX] }, source: SRC.bls, verified: "official", note: "Payrolls and the unemployment rate.", crowdKey: "payrolls", eventId: "jobs-2026-12-04" },
  { id: "umich-2026-12-04", kind: "sentiment", category: "jobs-growth", title: "UMich consumer sentiment (preliminary)", short: "UMich", at: et(2026, 12, 4, 10, 0), timeKnown: true, impact: "low", moves: { classes: ["equities"], symbols: [] }, source: SRC.umich, verified: "secondary", note: "Includes 1-year inflation expectations." },
  { id: "trade-2026-12-08", kind: "trade", category: "jobs-growth", title: "US trade balance", short: "Trade", at: et(2026, 12, 8, 8, 30), timeKnown: true, impact: "low", moves: { classes: ["fx"], symbols: [] }, source: SRC.bea, verified: "official" },
  { id: "retail-sales-2026-12-16", kind: "retail-sales", category: "jobs-growth", title: "US retail sales (November)", short: "Retail", at: et(2026, 12, 16, 8, 30), timeKnown: true, impact: "medium", moves: { classes: ALL, symbols: ["SPY", "QQQ"] }, source: SRC.census, verified: "secondary" },
  { id: "industrial-production-2026-12-16", kind: "industrial-production", category: "jobs-growth", title: "US industrial production", short: "Ind. prod", at: et(2026, 12, 16, 9, 15), timeKnown: true, impact: "low", moves: { classes: ["equities", "commodities"], symbols: [] }, source: SRC.g17, verified: "secondary" },
  { id: "trade-2027-01-07", kind: "trade", category: "jobs-growth", title: "US trade balance", short: "Trade", at: et(2027, 1, 7, 8, 30), timeKnown: true, impact: "low", moves: { classes: ["fx"], symbols: [] }, source: SRC.bea, verified: "official" },
  { id: "gdp-2026-12-23", kind: "gdp", category: "jobs-growth", title: "US GDP (Q3, third estimate)", short: "GDP", at: et(2026, 12, 23, 8, 30), timeKnown: true, impact: "medium", moves: { classes: ALL, symbols: RATES_PROXIES }, source: SRC.bea, verified: "official", note: "Third estimate: usually small revisions. Out with PCE." },

  // ---- Treasury supply -------------------------------------------------------------
  { id: "auction-3y-2026-12-07", kind: "auction", category: "supply", title: "3-year note auction", short: "3y auction", at: et(2026, 12, 7, 13, 0), timeKnown: true, impact: "low", moves: { classes: [], symbols: ["TLT"] }, source: SRC.treasury, verified: "official" },
  { id: "auction-10y-2026-12-08", kind: "auction", category: "supply", title: "10-year note auction (reopening)", short: "10y auction", at: et(2026, 12, 8, 13, 0), timeKnown: true, impact: "low", moves: { classes: [], symbols: ["TLT", "QQQ"] }, source: SRC.treasury, verified: "official", note: "A weak 10-year auction (tail) pushes yields up and long-duration assets down." },
  { id: "auction-30y-2026-12-10", kind: "auction", category: "supply", title: "30-year bond auction (reopening)", short: "30y auction", at: et(2026, 12, 10, 13, 0), timeKnown: true, impact: "low", moves: { classes: [], symbols: ["TLT"] }, source: SRC.treasury, verified: "official" },

  // ---- Crypto: unlocks, lock-ups, expiries -------------------------------------------
  { id: "lockup-spcx-2026-12-08", kind: "lockup", category: "crypto", title: "SpaceX 180-day IPO lock-up ends", short: "SPCX lock-up", at: et(2026, 12, 8, 9, 30), timeKnown: false, impact: "medium", moves: { classes: [], symbols: ["SPCX"] }, source: { name: "Phoenix market (SPCX)", url: "https://app.phoenix.trade/perps/SPCX" }, verified: "secondary", note: "About 328.4M shares become sellable. Date from secondary reporting, not checked against the filing." },
  { id: "unlock-pump-2026-12-11", kind: "unlock", category: "crypto", title: "PUMP token unlock", short: "PUMP unlock", at: Date.UTC(2026, 11, 11, 23, 14), timeKnown: true, impact: "medium", moves: { classes: [], symbols: ["PUMP"] }, source: llama("pump"), verified: "data", note: "About 6.9B PUMP: 4.17B team, 2.71B existing investors (cliff)." },
  { id: "lockup-ant-2026-12-15", kind: "lockup", category: "crypto", title: "Anthropic pre-IPO share release", short: "ANT release", at: et(2026, 12, 15, 9, 30), timeKnown: false, impact: "medium", moves: { classes: [], symbols: ["ANT"] }, source: { name: "Phoenix market (ANT)", url: "https://app.phoenix.trade/perps/ANT" }, verified: "secondary", note: "About 303M shares. Date from secondary reporting, not checked against a filing." },
  { id: "unlock-arb-2026-12-15", kind: "unlock", category: "crypto", title: "ARB token unlock", short: "ARB unlock", at: Date.UTC(2026, 11, 15, 10, 58), timeKnown: true, impact: "low", moves: { classes: [], symbols: ["ARB"] }, source: llama("arbitrum-foundation"), verified: "data", note: "92.6M ARB: 56.1M team and advisors, 36.5M investors." },
  { id: "unlock-zro-2026-12-20", kind: "unlock", category: "crypto", title: "ZRO token unlock", short: "ZRO unlock", at: Date.UTC(2026, 11, 20, 2, 31), timeKnown: true, impact: "low", moves: { classes: [], symbols: ["ZRO"] }, source: llama("layerzero"), verified: "data", note: "23.6M ZRO: core contributors and strategic partners." },
  { id: "unlock-mon-2026-12-24", kind: "unlock", category: "crypto", title: "MON token unlock", short: "MON unlock", at: Date.UTC(2026, 11, 24, 16, 17), timeKnown: true, impact: "medium", moves: { classes: [], symbols: ["MON"] }, source: llama("monad"), verified: "data", note: "About 493M MON: 410M investors, 82M Category Labs treasury." },
  { id: "expiry-deribit-2026-12-25", kind: "expiry", category: "crypto", title: "Deribit quarterly options expiry", short: "Deribit expiry", at: Date.UTC(2026, 11, 25, 8, 0), timeKnown: true, impact: "medium", moves: { classes: [], symbols: ["BTC", "ETH"] }, source: SRC.deribit, verified: "data", note: "About 176k BTC of option open interest (~$9.3B) expires at 08:00 UTC; pinning and hedging flows into it." },
  { id: "unlock-xpl-2026-12-25", kind: "unlock", category: "crypto", title: "XPL token unlock", short: "XPL unlock", at: Date.UTC(2026, 11, 25, 13, 15), timeKnown: true, impact: "medium", moves: { classes: [], symbols: ["XPL"] }, source: llama("plasma"), verified: "data", note: "About 228M XPL: ecosystem, team and investors." },
  { id: "unlock-lit-2026-12-29", kind: "unlock", category: "crypto", title: "LIT linear vesting starts", short: "LIT vesting", at: Date.UTC(2026, 11, 29, 5, 48), timeKnown: true, impact: "low", moves: { classes: [], symbols: ["LIT"] }, source: llama("lighter"), verified: "data", note: "About 3.2M LIT a week from team and investors from here on." },
  { id: "unlock-sui-2026-12-31", kind: "unlock", category: "crypto", title: "SUI unlocks (year end)", short: "SUI unlock", at: Date.UTC(2026, 11, 31, 1, 23), timeKnown: true, impact: "low", moves: { classes: [], symbols: ["SUI"] }, source: llama("sui-foundation"), verified: "data", note: "About 20M SUI across Dec 30 – Jan 1." },

  // ---- Market hours ------------------------------------------------------------------
  { id: "hours-quad-witching-2026-12-18", kind: "hours", category: "hours", title: "Quarterly options expiry (quad witching)", short: "Quad witching", at: et(2026, 12, 18, 9, 30), timeKnown: false, impact: "medium", moves: { classes: ["equities"], symbols: ["SPY", "QQQ"] }, source: SRC.nyse, verified: "rule", note: "Third Friday of the quarter: heavy volume at the open and close." },
  { id: "hours-early-close-2026-12-24", kind: "hours", category: "hours", title: "US equities close early", short: "Early close", at: et(2026, 12, 24, 13, 0), timeKnown: true, impact: "low", moves: { classes: ["equities"], symbols: [] }, source: SRC.nyse, verified: "secondary", note: "Cash equities close at 1:00pm ET; equity perps price off impact quotes after that." },
  { id: "hours-christmas-2026-12-25", kind: "hours", category: "hours", title: "Christmas: US markets closed", short: "Closed", at: et(2026, 12, 25, 0, 0), timeKnown: false, impact: "low", moves: { classes: ["equities", "commodities"], symbols: [] }, source: SRC.nyse, verified: "secondary", note: "Crypto and FX perps keep trading; equity and commodity perps run on impact pricing in thin liquidity." },
  { id: "hours-new-year-2027-01-01", kind: "hours", category: "hours", title: "New Year's Day: US markets closed", short: "Closed", at: et(2027, 1, 1, 0, 0), timeKnown: false, impact: "low", moves: { classes: ["equities", "commodities"], symbols: [] }, source: SRC.nyse, verified: "secondary" },

  // ---- Politics ----------------------------------------------------------------------
  { id: "politics-funding-deadline-2026-12-12", kind: "politics", category: "politics", title: "US government funding deadline", short: "Shutdown?", at: et(2026, 12, 12, 0, 0), timeKnown: false, impact: "medium", moves: { classes: ["fx", "equities"], symbols: ["SPY", "TLT"] }, source: SRC.polymarketShutdown, verified: "secondary", note: "Funding lapses after Saturday Dec 12 without a bill; the crowd prices a shutdown by then at about 20%.", crowdKey: "shutdown" },

  // ---- Sports (no Phoenix market; prediction traders hold outcome tokens) ----------------
  { id: "nfl-week-13-2026", kind: "sports", category: "sports", title: "NFL week 13", short: "NFL wk 13", at: Date.UTC(2026, 11, 4, 1, 15), endAt: Date.UTC(2026, 11, 8, 4, 30), timeKnown: true, impact: "low", moves: { classes: [], symbols: [] }, source: SRC.espn, verified: "data", note: "14 games, Thursday Dec 3 to Monday Dec 7.", crowdKey: "nfl" },
  { id: "nfl-week-14-2026", kind: "sports", category: "sports", title: "NFL week 14", short: "NFL wk 14", at: Date.UTC(2026, 11, 11, 1, 15), endAt: Date.UTC(2026, 11, 15, 4, 30), timeKnown: true, impact: "low", moves: { classes: [], symbols: [] }, source: SRC.espn, verified: "data", note: "15 games, Thursday Dec 10 to Monday Dec 14.", crowdKey: "nfl" },
  { id: "nfl-week-15-2026", kind: "sports", category: "sports", title: "NFL week 15", short: "NFL wk 15", at: Date.UTC(2026, 11, 18, 1, 15), endAt: Date.UTC(2026, 11, 22, 4, 30), timeKnown: true, impact: "low", moves: { classes: [], symbols: [] }, source: SRC.espn, verified: "data", note: "16 games, Thursday Dec 17 to Monday Dec 21.", crowdKey: "nfl" },
  { id: "cfp-first-round-2026", kind: "sports", category: "sports", title: "College Football Playoff, first round", short: "CFP R1", at: et(2026, 12, 18, 20, 0), endAt: et(2026, 12, 19, 23, 59), timeKnown: false, impact: "low", moves: { classes: [], symbols: [] }, source: SRC.cfp, verified: "secondary" },
  { id: "nfl-week-16-2026", kind: "sports", category: "sports", title: "NFL week 16 (Christmas games)", short: "NFL wk 16", at: Date.UTC(2026, 11, 25, 1, 15), endAt: Date.UTC(2026, 11, 29, 4, 30), timeKnown: true, impact: "low", moves: { classes: [], symbols: [] }, source: SRC.espn, verified: "data", note: "16 games, Thursday Dec 24 to Monday Dec 28.", crowdKey: "nfl" },
  { id: "nfl-week-17-2026", kind: "sports", category: "sports", title: "NFL week 17", short: "NFL wk 17", at: Date.UTC(2027, 0, 1, 1, 15), endAt: Date.UTC(2027, 0, 5, 4, 30), timeKnown: true, impact: "low", moves: { classes: [], symbols: [] }, source: SRC.espn, verified: "data", note: "16 games, Thursday Dec 31 to Monday Jan 4.", crowdKey: "nfl" },
];
