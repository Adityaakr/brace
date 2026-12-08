/**
 * What a page needs to read a trader's Phoenix account live in the browser
 * and price it through every upcoming release, the way the trade terminal
 * does: compact market specs (lot decimals, tiers, maintenance) and the
 * release calendar. Server only; client code imports the types.
 */
import { calendarEvents } from "@/lib/events";
import { getAccount } from "@/lib/phoenix";
import { getMarkets, type MarketInfo } from "@/lib/phoenix/markets";
import { eventsFor } from "@/lib/terminal/risk";
import { seedFromAccount } from "@/lib/terminal/seed";
import type { AssetClass, EventKind } from "@/lib/types";
import type { SpecRow } from "../trade/_lib/wire";

const DAY = 86_400_000;

/** An event the browser prices positions through (macro, rates, central banks, earnings…). */
export interface LiveEvent {
  id: string;
  kind: EventKind;
  short: string;
  title: string;
  releaseAt: number;
  moves: AssetClass[];
  symbol?: string;
  sourceZone: string;
}

/** Every market's spec as a ~60-byte tuple, and its asset class. */
export function specRows(markets: Iterable<MarketInfo>, only?: ReadonlySet<string>): { specs: SpecRow[]; classes: Record<string, AssetClass> } {
  const specs: SpecRow[] = [];
  const classes: Record<string, AssetClass> = {};
  for (const m of markets) {
    if (only && !only.has(m.symbol)) continue;
    classes[m.symbol] = m.assetClass;
    // Past the first 1x tier every tier is 1x too: two tiers price every size the ticket can send.
    const firstOne = m.tiers.findIndex((t) => t.maxLeverage <= 1);
    const tiers = (firstOne < 0 ? m.tiers : m.tiers.slice(0, firstOne + 1)).map((t): [number, number] => [t.maxLeverage, t.maxSizeBase]);
    specs.push([m.symbol, m.baseLotsDecimals, m.tickSize ?? 0, m.takerFee, m.makerFee, m.maintenanceFactor, m.isolatedOnly ? 1 : 0, tiers]);
  }
  return { specs, classes };
}

/** Releases from `back` days ago to `ahead` days out, every market (earnings included). */
export function liveEvents(now: number, markets: Iterable<MarketInfo>, { back = 14, ahead = 30 }: { back?: number; ahead?: number } = {}): LiveEvent[] {
  return calendarEvents({ from: now - back * DAY, to: now + ahead * DAY, markets }).map((e) => ({
    id: e.id,
    kind: e.kind,
    short: e.kind === "earnings" && e.symbol ? `${e.symbol} earnings` : e.short,
    title: e.title,
    releaseAt: e.releaseAt,
    moves: e.moves,
    ...(e.symbol ? { symbol: e.symbol } : {}),
    sourceZone: e.sourceZone,
  }));
}

/** Releases the cards price per market: the next three that move it. */
const EVENTS_PER_MARKET = 3;

/**
 * Everything <LiveAccount> needs for one owner: the server's own read as the
 * seed (null when Phoenix did not answer; the browser then reads it), market
 * specs and the upcoming releases. Shares lib/phoenix's 15 s per-wallet cache,
 * so a page that already read the account pays no second Phoenix call.
 *
 * When the server's read holds positions, only those markets' specs and their
 * next releases are sent (a few hundred bytes instead of ~115 markets and the
 * whole calendar); a market opened later makes the browser refresh the page.
 * With no positions, or when Phoenix did not answer, everything is sent.
 */
export async function liveDataFor(address: string, now: number) {
  const [account, markets] = await Promise.all([getAccount(address).catch(() => null), getMarkets()]);
  // Trim only to a read that holds positions: an empty or missing read sends every market, ready for whatever opens next.
  const held = account?.positions.length ? new Set(account.positions.map((p) => p.symbol)) : null;
  const { specs, classes } = specRows(markets.values(), held ?? undefined);
  const upcoming = liveEvents(now, markets.values(), { back: 1 / 24, ahead: 30 });
  let events = upcoming;
  if (held) {
    const keep = new Set<string>();
    for (const sym of held) for (const e of eventsFor(sym, classes[sym] ?? "crypto", upcoming, now).slice(0, EVENTS_PER_MARKET)) keep.add(e.id);
    events = upcoming.filter((e) => keep.has(e.id));
  }
  return {
    address,
    owner: account?.authority ?? address,
    seed: account ? seedFromAccount(account) : null,
    specs,
    classes,
    events,
    now,
  };
}

/**
 * Specs, asset classes and next releases for markets the page was not sent
 * (a position opened after it loaded, or a server read that missed it), so
 * the browser can price that position instead of hiding it. Symbols Phoenix
 * does not list come back in `unknown`.
 */
export async function liveMarketsFor(symbols: string[], now: number) {
  const markets = await getMarkets();
  const want = new Set(symbols.filter((s) => markets.has(s)));
  const { specs, classes } = specRows(markets.values(), want);
  const upcoming = liveEvents(now, markets.values(), { back: 1 / 24, ahead: 30 });
  const keep = new Set<string>();
  for (const sym of want) for (const e of eventsFor(sym, classes[sym] ?? "crypto", upcoming, now).slice(0, EVENTS_PER_MARKET)) keep.add(e.id);
  return { specs, classes, events: upcoming.filter((e) => keep.has(e.id)), unknown: symbols.filter((s) => !markets.has(s)) };
}
