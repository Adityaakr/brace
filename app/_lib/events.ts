/**
 * The slate for the UI. Event definitions use the shared EventDef type so
 * they drop straight into the odds engine; the UI adds what only the screen
 * needs (outcomes table, window bounds, display phrasing).
 *
 * When lib/events lands, EVENT_DEFS is replaced by its list and the rest of
 * this file stays.
 */
import { classifySymbol, jumpSdFor, RELEASE_OFFSET_MINUTES, WINDOW_MINUTES } from "@/config/models";
import type { EventDef } from "@/lib/types";
import type { Outcome, SlateEvent } from "./model";

const ET = "America/New_York";

export const EVENT_DEFS: EventDef[] = [
  {
    id: "jobs-2026-12-04",
    kind: "jobs",
    title: "US jobs report",
    short: "Jobs",
    releaseAt: Date.UTC(2026, 11, 4, 13, 30),
    sourceZone: ET,
    source: { name: "BLS", url: "https://www.bls.gov/schedule/news_release/empsit.htm" },
    moves: ["crypto", "equities", "commodities", "fx"],
    note: "November nonfarm payrolls and unemployment",
  },
  {
    id: "fed-2026-12-09",
    kind: "fomc",
    title: "Fed decision",
    short: "Fed",
    releaseAt: Date.UTC(2026, 11, 9, 19, 0),
    sourceZone: ET,
    source: { name: "Federal Reserve", url: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm" },
    moves: ["crypto", "equities", "commodities", "fx"],
    note: "FOMC rate decision, then the 2:30pm press conference",
  },
  {
    id: "cpi-2026-12-10",
    kind: "cpi",
    title: "US CPI",
    short: "CPI",
    releaseAt: Date.UTC(2026, 11, 10, 13, 30),
    sourceZone: ET,
    source: { name: "BLS", url: "https://www.bls.gov/schedule/news_release/cpi.htm" },
    moves: ["crypto", "equities", "commodities", "fx"],
    note: "November consumer prices",
  },
];

/**
 * Outcome ladders per event. Moves are BTC-equivalent and scale to other
 * assets by their release jump size. Kalshi-sourced odds are its public board
 * as of Dec 3 (read-only input, not tradable here).
 */
const OUTCOMES: Record<string, Outcome[]> = {
  "jobs-2026-12-04": [
    { label: "Hot: payrolls well above forecast", prob: 0.25, move: -0.012, source: "model" },
    { label: "In line", prob: 0.5, move: 0.001, source: "model" },
    { label: "Cold: payrolls well below forecast", prob: 0.25, move: 0.011, source: "model" },
  ],
  "fed-2026-12-09": [
    { label: "Hike above 25 bp", prob: 0.045, move: -0.03, source: "kalshi" },
    { label: "Hike 25 bp (priced)", prob: 0.94, move: -0.002, source: "kalshi" },
    { label: "Hold", prob: 0.015, move: 0.025, source: "kalshi" },
  ],
  "cpi-2026-12-10": [
    { label: "Hot: 0.4% or more m/m", prob: 0.25, move: -0.018, source: "model" },
    { label: "In line: 0.3%", prob: 0.5, move: 0.002, source: "model" },
    { label: "Cool: 0.2% or less", prob: 0.25, move: 0.016, source: "model" },
  ],
};

const PHRASE: Partial<Record<EventDef["kind"], string>> = {
  jobs: "the jobs report",
  fomc: "the Fed decision",
  "fomc-presser": "the Fed press conference",
  cpi: "the CPI print",
  pce: "the PCE print",
  gdp: "the GDP print",
};

const ALSO: Record<string, SlateEvent["also"]> = {
  "fed-2026-12-09": { label: "Press conference", at: new Date(Date.UTC(2026, 11, 9, 19, 30)).toISOString() },
};

/** Assets the event page always shows, plus whatever the wallet holds. */
export const HEADLINE_ASSETS = ["SOL", "ETH", "BTC"];

export function jumpSdOf(def: EventDef, symbol: string): number {
  return jumpSdFor(symbol, classifySymbol(symbol), def.kind, def.symbol);
}

export function toSlateEvent(def: EventDef, symbols: string[] = HEADLINE_ASSETS): SlateEvent {
  const start = def.releaseAt - RELEASE_OFFSET_MINUTES * 60_000;
  const jumpSd: Record<string, number> = {};
  for (const s of new Set([...HEADLINE_ASSETS, ...symbols])) jumpSd[s] = jumpSdOf(def, s);
  return {
    slug: def.id,
    kind: def.kind,
    title: def.title,
    short: def.short,
    phrase: PHRASE[def.kind] ?? def.title,
    detail: def.note ? `${def.note}, ${def.source.name}` : def.source.name,
    at: new Date(def.releaseAt).toISOString(),
    windowStart: new Date(start).toISOString(),
    windowEnd: new Date(start + WINDOW_MINUTES * 60_000).toISOString(),
    also: ALSO[def.id],
    outcomes: OUTCOMES[def.id] ?? [],
    jumpSd,
    sourceUrl: def.source.url,
  };
}

/** Scale a BTC-equivalent outcome move to `symbol` by relative jump size. */
export function moveFor(event: SlateEvent, symbol: string, btcMove: number): number {
  const btc = event.jumpSd.BTC || 0.012;
  const sd = event.jumpSd[symbol] ?? btc;
  return btcMove * (sd / btc);
}
