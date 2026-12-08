/**
 * What the Hedge and Neutralize section renders, read on the server per
 * request: the position to price (the trader's own, from the saved book, or a
 * labelled sample on a live market), the releases it can be priced through,
 * and the worked examples with their live liq odds.
 *
 * Everything is driven by the URL (`?sym=SOL&side=long&lev=10&e=…&m=hedge`,
 * or `?pos=SOL-0` for one of the trader's own positions), so every example is
 * a link, and a sample can be shared or read by an agent as it is.
 */
import { classifySymbol } from "@/config/models";
import { backtestKindOf, releaseHistory, type ReleaseHistory } from "@/lib/hedge/moves";
import { allEvents, eventMoves, findEvent, upcomingEvents } from "@/lib/events";
import { getAccount, getMarkets } from "@/lib/phoenix";
import { isAddress } from "@/lib/phoenix/address";
import { getMarketStats } from "@/lib/phoenix/stats";
import { flightEnabled, readTradeConfig } from "@/lib/trade/config";
import { contextOf, findPosition, positionKey, toTicketSeed, type TicketSeed } from "@/lib/trade/seed";
import { parseSample, sampleSeed, type SampleSpec } from "@/lib/trade/sample";
import { shieldTicket, timeoutTicket } from "@/lib/trade/plays";
import { orderbook, solPrice } from "@/lib/trade/server/phoenix";
import type { Account, AssetClass, EventDef } from "@/lib/types";
import { updownAsset, worldEventFor } from "@/lib/world/events";
import type { MarketInfo } from "@/lib/phoenix/markets";
import { savedBookAddress } from "../_lib/book";
import { METHODS, type HedgeTab, type Method } from "./methods";

export interface MinePosition {
  key: string;
  symbol: string;
  side: "long" | "short";
  leverage: number;
  notional: number;
  marginMode: "cross" | "isolated";
}

/** One of the trader's own positions as the "Your positions" desk lists it: live, through its next release. */
export interface YourRow {
  key: string;
  symbol: string;
  side: "long" | "short";
  leverage: number;
  notional: number;
  collateral: number;
  marginMode: "cross" | "isolated";
  markPrice: number;
  liquidationPrice: number;
  /** Adverse move to liquidation, fraction. */
  distance: number;
  unrealizedPnl: number;
  /** The next release that moves it, with the modeled liq odds through it held as is and in a quiet window. */
  event: { id: string; short: string; title: string; releaseAt: number } | null;
  odds: { withEvent: number; quiet: number } | null;
  /** Timeout's suggested target and the odds through the release at it. */
  cut: { leverage: number; withEvent: number } | null;
  /** Which World cover prices it on the Hedge tab: the Fed bracket, the hourly floor, or none. */
  cover: "hedge" | "floor" | null;
}

export interface Example {
  key: string;
  title: string;
  method: Method;
  /** What the play does in this example, one line. */
  line: string;
  href: string;
  eventShort: string;
  /** Liq odds through the release held as is, and with the play when the play changes them. */
  oddsNow: number;
  oddsAfter: number | null;
}

export interface StudioData {
  tab: HedgeTab;
  now: number;
  seed: TicketSeed;
  /** The sample's spec; null when pricing one of the trader's own positions. */
  sample: SampleSpec | null;
  /** Phoenix's max leverage on the sample's market. */
  maxLeverage: number | null;
  events: { id: string; short: string; title: string; releaseAt: number }[];
  /** The book's open Phoenix positions (`?a=` or the saved book); null when there is none. */
  mine: { address: string; from: "link" | "saved"; positions: MinePosition[]; error: string | null } | null;
  method: Method;
  /** Timeout's target leverage from the URL, when given. */
  target: number | null;
  examples: Example[];
  /** The book's positions, each priced through its own next release (empty with no book). */
  yours: YourRow[];
  /** `?pos=` named a position the book does not hold (closed, or another book's). */
  missingPos: string | null;
  /** How this market moved through past releases of this kind (the backtest's windows); null when it has none. */
  history: ReleaseHistory | null;
  /** Scheduled releases that move this market in the next seven days. */
  week: { id: string; short: string; title: string; kind: EventDef["kind"]; releaseAt: number }[];
  /** Phoenix's listed markets, for the cross-market panel (null when Phoenix did not answer). */
  listed: string[] | null;
}

export type StudioQuery = Partial<Record<"sym" | "side" | "lev" | "margin" | "e" | "m" | "pos" | "t" | "a", string>>;

const DAY = 86_400_000;

/** The releases a position can be priced through: two weeks ahead, never fewer than three, at most six (as the ticket shows them). */
function slate(events: EventDef[], now: number, symbol: string, cls: AssetClass): EventDef[] {
  return upcomingEvents(events, now)
    .filter((e) => eventMoves(e, { symbol }, cls))
    .filter((e, i) => i < 3 || e.releaseAt <= now + 14 * DAY)
    .slice(0, 6);
}

/** The next release of a kind that moves the symbol, within six weeks. */
function nextOf(events: EventDef[], now: number, symbol: string, cls: AssetClass, kind: EventDef["kind"]): EventDef | undefined {
  return upcomingEvents(events, now).find((e) => e.kind === kind && eventMoves(e, { symbol }, cls) && e.releaseAt <= now + 42 * DAY);
}

/** Which method a tab opens on for this position and release: Hedge where World lists the decision, Floor where it runs hourly rounds. */
export function defaultMethod(tab: HedgeTab, eventId: string, symbol: string): Method {
  if (tab === "neutralize") return "timeout";
  if (worldEventFor(eventId)) return "hedge";
  return updownAsset(symbol) ? "floor" : "hedge";
}

function parseMethod(tab: HedgeTab, m: string | undefined): Method | null {
  const found = METHODS.find((x) => x.id === m);
  return found && found.tab === tab ? found.id : null;
}

const assetClassOf = (markets: Map<string, MarketInfo> | null, symbol: string): AssetClass => markets?.get(symbol)?.assetClass ?? classifySymbol(symbol);

async function loadMine(address: string): Promise<{ account: Account | null; error: string | null }> {
  try {
    return { account: await getAccount(address), error: null };
  } catch {
    return { account: null, error: "Phoenix did not answer for your book; showing a sample until it does." };
  }
}

export async function loadStudio(tab: HedgeTab, q: StudioQuery, now: number): Promise<StudioData> {
  const config = readTradeConfig();
  const [markets, stats, saved] = await Promise.all([getMarkets().catch(() => null), getMarketStats().catch(() => null), savedBookAddress()]);
  // A link from a book (the portfolio's Hedge button) names it; otherwise the book saved on this device.
  const linked = q.a && isAddress(q.a.trim()) ? q.a.trim() : null;
  const address = linked ?? saved;
  const events = allEvents(markets?.values() ?? [], now);
  const mineRead = address ? await loadMine(address) : null;
  const account = mineRead?.account ?? null;
  // A book with open positions opens on its first one, unless the URL asks for a sample (an example, the Sample chip).
  const wantsSample = !!(q.sym || q.side || q.lev || q.margin);
  const own = account ? (q.pos ? findPosition(account, q.pos) : !wantsSample ? account.positions[0] : undefined) : undefined;
  const missingPos = q.pos && !own ? q.pos : null;

  const builderFeeBps = flightEnabled(config) ? config.builderFeeBps : 0;
  const common = {
    builderFeeBps,
    flightRouted: flightEnabled(config),
    defaultSlippageBps: config.defaultSlippageBps,
    maxSlippageBps: config.maxSlippageBps,
  };

  const pickEvent = (symbol: string, cls: AssetClass): EventDef | undefined => {
    const wanted = q.e ? findEvent(events, q.e) : undefined;
    if (wanted && upcomingEvents([wanted], now).length) return wanted;
    // The Hedge tab leads with the next Fed decision when World lists it (Hedge's bracket market).
    if (tab === "hedge" && (q.m ?? "hedge") === "hedge") {
      const fed = nextOf(events, now, symbol, cls, "fomc");
      if (fed && worldEventFor(fed.id)) return fed;
    }
    return slate(events, now, symbol, cls)[0] ?? upcomingEvents(events, now)[0];
  };

  let seed: TicketSeed;
  let sample: SampleSpec | null = null;
  let maxLeverage: number | null = null;
  let symbol: string;
  if (own) {
    symbol = own.symbol;
    const cls = assetClassOf(markets, symbol);
    const event = pickEvent(symbol, cls);
    if (!event) throw new Error("No upcoming release on the slate.");
    const [book, solUsd] = await Promise.all([orderbook(config, symbol).catch(() => null), solPrice(config)]);
    seed = toTicketSeed({ account: account!, position: own, event, takerFee: markets?.get(symbol)?.takerFee ?? 0.00035, book, solUsd, demo: false, ...common });
  } else {
    const wantedMarket = markets?.get((q.sym ?? "").toUpperCase());
    const base = parseSample({ ...q, sym: wantedMarket ? q.sym : undefined });
    const market = markets?.get(base.symbol) ?? null;
    maxLeverage = market?.tiers[0]?.maxLeverage ?? null;
    sample = parseSample({ ...q, sym: base.symbol }, maxLeverage);
    symbol = sample.symbol;
    const cls = assetClassOf(markets, symbol);
    const event = pickEvent(symbol, cls);
    if (!event) throw new Error("No upcoming release on the slate.");
    const [book, solUsd] = await Promise.all([orderbook(config, symbol).catch(() => null), solPrice(config)]);
    const mark = stats?.get(symbol)?.markPrice ?? book?.mid ?? null;
    if (!mark || !market) throw new Error(`Phoenix did not answer for ${symbol}; the sample needs its live mark.`);
    seed = sampleSeed({ spec: sample, mark, market, event, book, solUsd, ...common });
  }

  const cls = assetClassOf(markets, symbol);
  const list = slate(events, now, symbol, cls);
  if (!list.some((e) => e.id === seed.event.id)) {
    const cur = findEvent(events, seed.event.id);
    if (cur) list.unshift(cur);
  }

  const method = parseMethod(tab, q.m) ?? defaultMethod(tab, seed.event.id, symbol);
  const t = Number(q.t);
  const kind = backtestKindOf(seed.event.kind, seed.event.id);
  const week = upcomingEvents(events, now)
    .filter((e) => e.releaseAt <= now + 7 * DAY && eventMoves(e, { symbol }, cls))
    .map((e) => ({ id: e.id, short: e.short, title: e.title, kind: e.kind, releaseAt: e.releaseAt }));
  return {
    tab,
    now,
    seed,
    sample,
    maxLeverage,
    events: list.slice(0, 6).map((e) => ({ id: e.id, short: e.short, title: e.title, releaseAt: e.releaseAt })),
    mine: address
      ? {
          address,
          from: linked ? ("link" as const) : ("saved" as const),
          error: mineRead?.error ?? null,
          positions: (account?.positions ?? []).map((p) => ({
            key: positionKey(p),
            symbol: p.symbol,
            side: p.side,
            leverage: p.leverage,
            notional: p.notional,
            marginMode: p.marginMode,
          })),
        }
      : null,
    method,
    target: Number.isFinite(t) && t >= 0 ? t : null,
    examples: examples(tab, { events, now, markets, stats, solUsd: seed.solUsd, common }),
    yours: account ? yourRows(account, { events, now, markets, solUsd: seed.solUsd, common }) : [],
    missingPos,
    history: kind ? releaseHistory(symbol, kind) : null,
    week,
    listed: markets ? [...markets.keys()] : null,
  };
}

/** The book's positions, each through the next release that moves it: odds held as is, and at Timeout's suggested cut. */
function yourRows(
  account: Account,
  args: {
    events: EventDef[];
    now: number;
    markets: Map<string, MarketInfo> | null;
    solUsd: number;
    common: { builderFeeBps: number; flightRouted: boolean; defaultSlippageBps: number; maxSlippageBps: number };
  },
): YourRow[] {
  return account.positions.map((p) => {
    const cls = assetClassOf(args.markets, p.symbol);
    const event = slate(args.events, args.now, p.symbol, cls)[0] ?? null;
    const lev = p.collateral > 0 ? p.notional / p.collateral : p.leverage;
    let odds: YourRow["odds"] = null;
    let cut: YourRow["cut"] = null;
    let distance = 0;
    let liquidationPrice = p.phoenixLiquidationPrice ?? 0;
    if (event) {
      // Odds only: they do not depend on the book, so the desk skips a book read per position.
      const seed = toTicketSeed({ account, position: p, event, takerFee: args.markets?.get(p.symbol)?.takerFee ?? 0.00035, book: null, solUsd: args.solUsd, demo: false, ...args.common });
      const ctx = contextOf(seed);
      const held = timeoutTicket(ctx, { targetLeverage: lev });
      odds = { withEvent: held.before.withEvent, quiet: held.before.quiet };
      distance = held.before.distance;
      liquidationPrice = held.before.liquidationPrice;
      const target = Math.max(1, Math.min(5, Math.floor(lev / 2)));
      if (lev > target + 0.5) cut = { leverage: target, withEvent: timeoutTicket(ctx, { targetLeverage: target }).after.withEvent };
    }
    return {
      key: positionKey(p),
      symbol: p.symbol,
      side: p.side,
      leverage: lev,
      notional: p.notional,
      collateral: p.collateral,
      marginMode: p.marginMode,
      markPrice: p.markPrice,
      liquidationPrice,
      distance,
      unrealizedPnl: p.unrealizedPnl,
      event: event ? { id: event.id, short: event.short, title: event.title, releaseAt: event.releaseAt } : null,
      odds,
      cut,
      cover: event && worldEventFor(event.id) ? "hedge" : updownAsset(p.symbol) ? "floor" : null,
    };
  });
}

interface ExampleSpec {
  key: string;
  method: Method;
  spec: SampleSpec;
  kind: EventDef["kind"];
  target?: number;
  line: (e: EventDef) => string;
}

const HEDGE_EXAMPLES: ExampleSpec[] = [
  {
    key: "sol-fed-hedge",
    method: "hedge",
    spec: { symbol: "SOL", side: "long", leverage: 20, margin: 1_000 },
    kind: "fomc",
    line: () => "Keep the full size; buy World's most hawkish Fed bracket, sized to pay back the margin at risk.",
  },
  {
    key: "btc-cpi-floor",
    method: "floor",
    spec: { symbol: "BTC", side: "long", leverage: 20, margin: 1_000 },
    kind: "cpi",
    line: () => "Keep the full size; buy World's hourly BTC Down round over the print. It pays if BTC closes the hour lower.",
  },
  {
    key: "eth-fed-short",
    method: "hedge",
    spec: { symbol: "ETH", side: "short", leverage: 20, margin: 1_000 },
    kind: "fomc",
    line: () => "A short fears a dovish surprise: buy World's “No change” bracket instead.",
  },
];

const NEUTRALIZE_EXAMPLES: ExampleSpec[] = [
  {
    key: "sol-cpi-timeout",
    method: "timeout",
    spec: { symbol: "SOL", side: "long", leverage: 20, margin: 500 },
    kind: "cpi",
    target: 5,
    line: () => "Cut to 5x five minutes before the print with a reduce-only order, buy the size back when the window closes.",
  },
  {
    key: "btc-cpi-flat",
    method: "flat",
    spec: { symbol: "BTC", side: "long", leverage: 20, margin: 1_000 },
    kind: "cpi",
    target: 0,
    line: () => "Close the whole position before the print (0 delta through it), reopen the same size after.",
  },
  {
    key: "eth-jobs-shield",
    method: "shield",
    spec: { symbol: "ETH", side: "long", leverage: 20, margin: 500 },
    kind: "jobs",
    line: () => "Keep the full size; move idle cross margin into the isolated position for the window, then back.",
  },
];

function examples(
  tab: HedgeTab,
  args: {
    events: EventDef[];
    now: number;
    markets: Map<string, MarketInfo> | null;
    stats: Awaited<ReturnType<typeof getMarketStats>>;
    solUsd: number;
    common: { builderFeeBps: number; flightRouted: boolean; defaultSlippageBps: number; maxSlippageBps: number };
  },
): Example[] {
  const out: Example[] = [];
  for (const x of tab === "hedge" ? HEDGE_EXAMPLES : NEUTRALIZE_EXAMPLES) {
    const market = args.markets?.get(x.spec.symbol);
    const mark = args.stats?.get(x.spec.symbol)?.markPrice;
    if (!market || !mark) continue;
    const cls = market.assetClass ?? classifySymbol(x.spec.symbol);
    const event = nextOf(args.events, args.now, x.spec.symbol, cls, x.kind);
    if (!event) continue;
    if (x.method === "hedge" && !worldEventFor(event.id)) continue;
    const spec = { ...x.spec, leverage: Math.min(x.spec.leverage, market.tiers[0]?.maxLeverage ?? x.spec.leverage) };
    // Odds only: they do not depend on the book, so examples skip three book reads.
    const seed = sampleSeed({ spec, mark, market, event, book: null, solUsd: args.solUsd, ...args.common });
    const ctx = contextOf(seed);
    const now = timeoutTicket(ctx, { targetLeverage: spec.leverage });
    let after: number | null = null;
    if (x.method === "timeout" || x.method === "flat") after = timeoutTicket(ctx, { targetLeverage: x.target ?? 0 }).after.withEvent;
    if (x.method === "shield") after = shieldTicket(ctx, { amount: seed.crossFreeCollateral }).after.withEvent;
    const params = new URLSearchParams({ sym: spec.symbol, side: spec.side, lev: String(spec.leverage), margin: String(spec.margin), e: event.id, m: x.method });
    if (x.target !== undefined) params.set("t", String(x.target));
    const sideWord = spec.side === "long" ? "long" : "short";
    out.push({
      key: x.key,
      title: `${spec.symbol} ${sideWord} ${spec.leverage}x into ${event.kind === "fomc" ? "the Fed" : event.kind === "jobs" ? "the jobs report" : event.short}`,
      method: x.method,
      line: x.line(event),
      href: `${tab === "hedge" ? "/hedge" : "/hedge/neutralize"}?${params}#calculator`,
      eventShort: event.short,
      oddsNow: now.before.withEvent,
      oddsAfter: after,
    });
  }
  return out;
}
