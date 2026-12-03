/**
 * lib/events EventDef → the UI's SlateEvent. The engine and receipts use the
 * EventDef; the screen adds window bounds, phrasing, an outcomes ladder and
 * per-asset jump sizes (from config/models, the same numbers the engine uses).
 */
import { classifySymbol, jumpSdFor, RELEASE_OFFSET_MINUTES, WINDOW_MINUTES } from "@/config/models";
import { MACRO_EVENTS } from "@/lib/events";
import type { EventDef } from "@/lib/types";
import type { Outcome, SlateEvent } from "./model";

export { MACRO_EVENTS };
/** Alias kept for callers written against the pre-lib/events name. */
export const EVENT_DEFS: EventDef[] = MACRO_EVENTS;

/**
 * Outcome ladders. `move` is BTC-equivalent and scales to other assets by
 * their jump size. Market-sourced odds are Polymarket's public board on Dec 3
 * ("fed-decision-in-december", read-only input, never tradable here); no
 * Kalshi prices are hard-coded, so KALSHI_PUBLIC_DISPLAY=0 hides Kalshi everywhere.
 */
const OUTCOMES: Record<string, Outcome[]> = {
  "jobs-2026-12-04": [
    { label: "Hot: payrolls well above forecast", prob: 0.25, move: -0.012, source: "model" },
    { label: "In line", prob: 0.5, move: 0.001, source: "model" },
    { label: "Cold: payrolls well below forecast", prob: 0.25, move: 0.011, source: "model" },
  ],
  "fed-2026-12-09": [
    { label: "Hike above 25 bp", prob: 0.035, move: -0.03, source: "polymarket" },
    { label: "Hike 25 bp (priced)", prob: 0.95, move: -0.002, source: "polymarket" },
    { label: "Hold", prob: 0.012, move: 0.025, source: "polymarket" },
  ],
  "cpi-2026-12-10": [
    { label: "Hot: 0.4% or more m/m", prob: 0.25, move: -0.018, source: "model" },
    { label: "In line: 0.3%", prob: 0.5, move: 0.002, source: "model" },
    { label: "Cool: 0.2% or less", prob: 0.25, move: 0.016, source: "model" },
  ],
  "cpi-2026-11-10": [
    { label: "Printed hot: +0.4% vs 0.3%", prob: 1, move: -0.016, source: "model" },
  ],
};

/** Any event without a ladder gets the jump distribution itself, in sigmas of each asset's own jump. */
const SIGMA_LADDER: Outcome[] = [
  { label: "Shock down (−2σ)", prob: 0.023, move: 0, sigma: -2, source: "model" },
  { label: "Down (−1σ)", prob: 0.136, move: 0, sigma: -1, source: "model" },
  { label: "Up (+1σ)", prob: 0.136, move: 0, sigma: 1, source: "model" },
  { label: "Shock up (+2σ)", prob: 0.023, move: 0, sigma: 2, source: "model" },
];

const PHRASE: Partial<Record<EventDef["kind"], string>> = {
  jobs: "the jobs report",
  fomc: "the Fed decision",
  "fomc-presser": "the Fed press conference",
  cpi: "the CPI print",
  pce: "the PCE print",
  gdp: "the GDP print",
};

/** Assets the event page shows for macro events, plus whatever the wallet holds. */
export const HEADLINE_ASSETS = ["SOL", "ETH", "BTC"];

export function jumpSdOf(def: EventDef, symbol: string): number {
  return jumpSdFor(symbol, classifySymbol(symbol), def.kind, def.symbol);
}

export function toSlateEvent(def: EventDef, symbols: string[] = []): SlateEvent {
  const start = def.releaseAt - RELEASE_OFFSET_MINUTES * 60_000;
  const base = def.kind === "earnings" && def.symbol ? [def.symbol] : HEADLINE_ASSETS;
  const jumpSd: Record<string, number> = {};
  for (const s of new Set([...base, ...symbols])) {
    const sd = jumpSdOf(def, s);
    if (sd > 0 || base.includes(s)) jumpSd[s] = sd;
  }
  return {
    slug: def.id,
    kind: def.kind,
    title: def.title,
    short: def.short,
    phrase: def.kind === "earnings" ? `${def.short} earnings` : (PHRASE[def.kind] ?? def.title),
    detail: def.note ? `${def.note.replace(/\.$/, "")} · ${def.source.name}` : def.source.name,
    at: new Date(def.releaseAt).toISOString(),
    windowStart: new Date(start).toISOString(),
    windowEnd: new Date(start + WINDOW_MINUTES * 60_000).toISOString(),
    also: def.kind === "fomc" ? { label: "Press conference", at: new Date(def.releaseAt + 30 * 60_000).toISOString() } : undefined,
    outcomes: OUTCOMES[def.id] ?? SIGMA_LADDER,
    jumpSd,
    sourceUrl: def.source.url,
  };
}

/** An outcome's move for `symbol`: sigma ladders use the asset's own jump; BTC-equivalent moves scale by jump ratio. */
export function moveFor(event: SlateEvent, symbol: string, o: Pick<Outcome, "move" | "sigma">): number {
  const sd = event.jumpSd[symbol];
  if (o.sigma !== undefined) return o.sigma * (sd ?? 0);
  const btc = event.jumpSd.BTC || 0.012;
  return o.move * ((sd ?? btc) / btc);
}
