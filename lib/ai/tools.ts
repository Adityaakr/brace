/**
 * Brace AI's tools: read-only windows onto Brace's own live data. None of
 * them can place an order, sign, move funds or fetch an arbitrary URL; the
 * worst a manipulated call can do is read public data.
 *
 * The list is a constant in a fixed order so the cached prompt prefix
 * (tools, then system) is byte-identical on every request. Inputs are
 * validated here (the model's output is untrusted), results are JSON with
 * their source and read time, and every event or market a tool returns is
 * remembered so the answer's cards can be built from what was actually read.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { STATIC_ROWS } from "@/lib/calendar/calendar";
import type { CalendarCategory, CalendarRow, Impact } from "@/lib/calendar/types";
import type { CrowdMarket } from "@/lib/crowd/types";
import { ROUND_ASSETS, type UpDownBoard } from "@/lib/world/updown";
import type { EventCard, MarketCard, MovesCard, OddsCard, WorldCard } from "./types";
import { crowdFacts, eventCard, eventPath, marketCard, marketFacts, marketPath, odds20, pct, pctLabel, priceLabel, rowFacts, text, type MarketLike } from "./shape";

/** A Phoenix market an event moves, with Brace's numbers through it. */
export interface ImpactFacts {
  symbol: string;
  name: string;
  mark: number | null;
  change24h: number | null;
  oiUsd: number;
  maxLeverage: number;
  /** 1σ release-minute move, fraction. */
  move: number;
  /** Worst-side odds by leverage, fractions. */
  odds: { leverage: number; p: number }[];
  odds20: number;
  safe: number;
}

export interface EventDetail {
  row: CalendarRow;
  crowd: CrowdMarket | null;
  impact: ImpactFacts[];
  marketsMoved: number;
  oiMovedUsd: number;
  receipt: boolean;
  sameDay: CalendarRow[];
  /** How BTC, ETH and SOL moved in the hour after past releases of this kind (fractions), or null. */
  history?: {
    noun: string;
    source: string;
    assets: { asset: string; n: number; median: number; p75: number; max: number; quietMedian: number; ratio: number }[];
  } | null;
}

export interface HypoOdds {
  symbol: string;
  side: "long" | "short";
  leverage: number;
  /** Leverage actually used (capped at the market max). */
  usedLeverage: number;
  maintenanceRate: number;
  /** Price move to liquidation, fraction. */
  distance: number;
  withEvent: number;
  quiet: number;
  event: { id: string; title: string; at: number } | null;
  inputs: { annualVol: number; jumpSd: number; windowMinutes: number };
}

export interface BookFacts {
  address: string;
  equityUsd: number | null;
  positions: {
    symbol: string;
    side: "long" | "short";
    size: number;
    notionalUsd: number;
    entryPrice: number;
    markPrice: number;
    leverage: number;
    marginMode: "isolated" | "cross";
    unrealizedPnlUsd: number;
    liquidationPrice: number | null;
    distanceToLiq: number;
    next: { id: string; title: string; at: number; withEvent: number; quiet: number } | null;
  }[];
}

/** Everything the tools read. The app wires it to lib/phoenix, lib/calendar and lib/crowd; tests use fakes. */
export interface AiData {
  calendar(from: number, to: number): Promise<CalendarRow[]>;
  markets(): Promise<MarketLike[]>;
  event(id: string): Promise<EventDetail | null>;
  crowd(key: string): Promise<CrowdMarket | null>;
  odds(q: { symbol: string; side: "long" | "short"; leverage: number; eventId?: string }): Promise<HypoOdds | { error: string }>;
  /** The signed-in trader's book; null when signed out. */
  book(): Promise<BookFacts | null>;
  /** World's open Up/Down rounds for an asset (World is Brace's prediction-market venue); null when World is off. */
  world?(asset: string): Promise<UpDownBoard | null>;
}

const CATEGORIES: CalendarCategory[] = ["rates", "inflation", "jobs-growth", "supply", "earnings", "crypto", "hours", "commodities", "politics", "sports"];
const IMPACTS: Impact[] = ["low", "medium", "high"];
export const CROWD_KEYS = [
  "fed", "boc", "snb", "ecb", "boe", "boj", "cpi", "core-cpi", "core-pce", "payrolls", "unemployment", "gdp",
  "sol-week", "btc-week", "eth-week", "sol-month", "btc-month", "eth-month", "avgo-eps", "shutdown", "nfl",
] as const;

type Tool = Anthropic.Beta.BetaTool;

/** Tool list, fixed order (part of the cached prefix). */
export const TOOLS: Tool[] = [
  {
    name: "list_events",
    description:
      "Brace's event calendar, soonest first: central-bank decisions, US data prints (CPI, PCE, jobs, GDP, claims, PPI, retail sales), Treasury auctions, earnings, token unlocks and expiries, commodities (EIA), market-hours changes, politics and sports. Each row has its time (ISO and ET), impact, consensus and prior where known, the asset classes and Phoenix symbols it moves, its crowd-odds key, its Brace page and its official source. Use it for any question about what is coming up, what moves a market, or what happened recently.",
    input_schema: {
      type: "object",
      properties: {
        days_ahead: { type: "integer", minimum: 0, maximum: 60, description: "How far ahead to look, days (default 7)." },
        days_back: { type: "integer", minimum: 0, maximum: 30, description: "Also include rows from this many days ago (default 0)." },
        category: { type: "string", enum: CATEGORIES, description: "Only this category." },
        min_impact: { type: "string", enum: IMPACTS, description: "Minimum impact (default low = everything)." },
        symbol: { type: "string", description: "Only rows that move this Phoenix market, e.g. SOL, NVDA, EURUSD." },
        limit: { type: "integer", minimum: 1, maximum: 40, description: "Max rows (default 15)." },
      },
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
  {
    name: "get_event",
    description:
      "One event in depth: its calendar row, what the prediction markets price (outcomes and probabilities, with source and read time), how many Phoenix perps it moves and their open interest, the markets it moves most with each one's typical release move and modeled liq odds at 5x/10x/20x/max, the highest leverage under 1% liq odds, how BTC, ETH and SOL moved in the hour after past releases of the same kind (measured, where Brace has the history), other events the same day, and whether a receipt (what Brace quoted vs what happened) exists. Pass the id from list_events.",
    input_schema: {
      type: "object",
      properties: { event_id: { type: "string", description: "Event id, e.g. fed-2026-12-09 or cpi-2026-12-10." } },
      required: ["event_id"],
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
  {
    name: "get_market",
    description:
      "One Phoenix perp market: mark price, 24h change, volume, open interest, funding APR, max leverage and maintenance margin, its next scheduled event with modeled isolated liq odds by leverage and the safe leverage under 1%, and the upcoming events (14 days) that move it.",
    input_schema: {
      type: "object",
      properties: { symbol: { type: "string", description: "Phoenix symbol, e.g. SOL, BTC, ETH, NVDA, EURUSD, WTIOIL." } },
      required: ["symbol"],
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
  {
    name: "list_markets",
    description:
      "Phoenix perp markets ranked by open interest, 24h volume, 24h move, or event risk (20x liq odds through the next event, or odds at the max leverage for a market capped under 20x). Use it for market-wide questions: biggest markets, top movers, the markets most at risk into the next print.",
    input_schema: {
      type: "object",
      properties: {
        asset_class: { type: "string", enum: ["crypto", "equities", "fx", "commodities"], description: "Only this asset class." },
        sort: { type: "string", enum: ["open_interest", "volume", "move", "event_risk"], description: "Ranking (default open_interest)." },
        limit: { type: "integer", minimum: 1, maximum: 25, description: "Max rows (default 10)." },
      },
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
  {
    name: "get_crowd_odds",
    description:
      "What the crowd prices for one question, read as odds data (Jupiter Prediction Markets first, then Polymarket, Hyperliquid); not where Brace trades (for a calendar event, get_event already includes this): every outcome's probability, traded volume and when Brace read it. Keys: fed, boc, snb, ecb, boe, boj, cpi, core-cpi, core-pce, payrolls, unemployment, gdp, sol-week, btc-week, eth-week, sol-month, btc-month, eth-month, avgo-eps, shutdown, nfl. Calendar rows carry their crowdKey.",
    input_schema: {
      type: "object",
      properties: { key: { type: "string", enum: [...CROWD_KEYS] } },
      required: ["key"],
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
  {
    name: "get_world_markets",
    description:
      "World (world.xyz), the prediction-market venue Brace trades on: the open Up/Down round in each window (5 min, 15 min, 1 hour) for an asset, with the price to beat (Chainlink open), World's Up probability, the Up and Down asks, time left, and the settlement rule (Chainlink 60-second average; Up wins at or above the open). Users trade these from the trade page in their own wallet.",
    input_schema: {
      type: "object",
      properties: { asset: { type: "string", enum: [...ROUND_ASSETS] } },
      required: ["asset"],
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
  {
    name: "liq_odds",
    description:
      "Brace's model for a hypothetical isolated position: the price move to liquidation at that leverage, the modeled probability price touches it in the 90-minute window around an event's release, the same window on a quiet day, and the model inputs. Defaults to the market's next event. For education and risk understanding only.",
    input_schema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Phoenix symbol." },
        side: { type: "string", enum: ["long", "short"] },
        leverage: { type: "number", minimum: 1, maximum: 200 },
        event_id: { type: "string", description: "Event id (optional; default the next event that moves the market)." },
      },
      required: ["symbol", "side", "leverage"],
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
  {
    name: "my_positions",
    description:
      "The signed-in user's open Phoenix positions, read-only: side, size, entry and mark, leverage, margin mode, unrealized PnL, liquidation price and distance, and modeled liq odds through the next event in 14 days that moves each one. Returns signedIn false when no wallet is saved on this device.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
    eager_input_streaming: true,
  },
];

/** What a step says while it runs. */
export const TOOL_LABEL: Record<string, string> = {
  list_events: "Reading the event calendar",
  get_event: "Opening the event",
  get_market: "Reading the market",
  list_markets: "Scanning Phoenix markets",
  get_crowd_odds: "Checking the crowd's odds",
  get_world_markets: "Reading World's live rounds",
  liq_odds: "Running the liq-odds model",
  my_positions: "Reading your positions",
};

/** What a step says once it is done. */
export const TOOL_PAST: Record<string, string> = {
  list_events: "Read the event calendar",
  get_event: "Opened the event",
  get_market: "Read the market",
  list_markets: "Scanned Phoenix markets",
  get_crowd_odds: "Checked the crowd's odds",
  get_world_markets: "Read World's live rounds",
  liq_odds: "Ran the liq-odds model",
  my_positions: "Read your positions",
};

/** The model as a source: its numbers are modeled, and the page says how. */
export const MODEL_SOURCE = "Brace liq-odds model";
const MODEL_HREF = "/how-it-works";

const CATEGORY_NAME: Record<CalendarCategory, string> = {
  rates: "rates",
  inflation: "inflation",
  "jobs-growth": "jobs and growth",
  supply: "supply",
  earnings: "earnings",
  crypto: "crypto",
  hours: "market hours",
  commodities: "commodities",
  politics: "politics",
  sports: "sports",
};
const SORT_NAME = { open_interest: "open interest", volume: "24h volume", move: "24h move", event_risk: "event risk" } as const;

// ---------- input validation ----------

class BadInput extends Error {}

function obj(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new BadInput("input must be an object");
  return input as Record<string, unknown>;
}
function optInt(v: unknown, name: string, min: number, max: number, def: number): number {
  if (v === undefined || v === null) return def;
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) throw new BadInput(`${name} must be a number`);
  return Math.min(max, Math.max(min, Math.round(n)));
}
function optEnum<T extends string>(v: unknown, name: string, allowed: readonly T[]): T | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || !(allowed as readonly string[]).includes(v)) throw new BadInput(`${name} must be one of ${allowed.join(", ")}`);
  return v as T;
}
function symbolOf(v: unknown): string {
  if (typeof v !== "string") throw new BadInput("symbol must be a string");
  const s = v.trim().toUpperCase().replace(/-PERP$/, "");
  if (!/^[A-Z0-9]{1,16}$/.test(s)) throw new BadInput("symbol must look like SOL or NVDA");
  return s;
}
function eventIdOf(v: unknown): string {
  if (typeof v !== "string") throw new BadInput("event_id must be a string");
  const s = v.trim().toLowerCase().replace(/^\/?e\//, "");
  if (!/^[a-z0-9][a-z0-9-]{1,80}$/.test(s)) throw new BadInput("event_id must look like fed-2026-12-09");
  return s;
}

// ---------- the registry behind the answer's cards ----------

export class Registry {
  readonly events = new Map<string, EventCard>();
  readonly markets = new Map<string, MarketCard>();
  /** Data cards, one per read that returned them, in the order read. */
  readonly odds: OddsCard[] = [];
  readonly world = new Map<string, WorldCard>();
  readonly moves = new Map<string, MovesCard>();
  /** Where this answer's data came from, in the order read: names the panel shows as source marks. */
  readonly sources = new Set<string>();
  /** A link for a source, where Brace has one (https, or a Brace path). */
  readonly links = new Map<string, string>();
  addSource(name: string | null | undefined, url?: string | null) {
    const n = name?.trim().slice(0, 60);
    if (!n) return;
    this.sources.add(n);
    const u = url?.trim();
    if (u && !this.links.has(n) && u.length <= 300 && (/^https:\/\/[^\s]+$/.test(u) || /^\/(?!\/)[^\s]*$/.test(u))) this.links.set(n, u);
  }
  addEvent(c: EventCard) {
    if (!this.events.has(c.id) || c.crowd || c.lead) this.events.set(c.id, c);
  }
  addMarket(m: MarketLike) {
    this.markets.set(m.symbol, marketCard(m));
    this.addSource("phoenix", "https://phoenix.trade");
  }
}

// ---------- execution ----------

const DAY = 86_400_000;
const MAX_RESULT_CHARS = 14_000;

export interface ToolOutcome {
  content: string;
  isError: boolean;
  /** For the panel's step: what was read ("Fed decision", "SOL 20x long"), and what came back ("12 events"). */
  detail?: string;
  summary?: string;
}

/**
 * What a step reads, from its input alone, before it runs: "SOL", "next 7 days · high impact",
 * "SOL 20x long". Only values that pass the same checks runTool applies; anything else, nothing.
 */
export function stepDetail(name: string, input: unknown): string | undefined {
  try {
    const a = obj(input);
    switch (name) {
      case "list_events": {
        const ahead = optInt(a.days_ahead, "days_ahead", 0, 60, 7);
        const back = optInt(a.days_back, "days_back", 0, 30, 0);
        const cat = optEnum(a.category, "category", CATEGORIES);
        const imp = optEnum(a.min_impact, "min_impact", IMPACTS);
        const sym = a.symbol === undefined || a.symbol === null || a.symbol === "" ? undefined : symbolOf(a.symbol);
        const span = back ? `last ${back} to next ${ahead} days` : ahead === 1 ? "next day" : `next ${ahead} days`;
        return [span, cat ? CATEGORY_NAME[cat] : undefined, imp === "high" ? "high impact" : imp === "medium" ? "medium+ impact" : undefined, sym].filter(Boolean).join(" · ");
      }
      case "get_event": {
        // The title when the static slate knows the id ("Fed decision"), else the id itself.
        const id = eventIdOf(a.event_id);
        return STATIC_ROWS.find((r) => r.id === id)?.title ?? id;
      }
      case "get_market":
        return symbolOf(a.symbol);
      case "list_markets": {
        const cls = optEnum(a.asset_class, "asset_class", ["crypto", "equities", "fx", "commodities"] as const);
        const sort = optEnum(a.sort, "sort", ["open_interest", "volume", "move", "event_risk"] as const) ?? "open_interest";
        return [`by ${SORT_NAME[sort]}`, cls].filter(Boolean).join(" · ");
      }
      case "get_crowd_odds":
        return optEnum(a.key, "key", CROWD_KEYS);
      case "get_world_markets":
        return optEnum(a.asset, "asset", ROUND_ASSETS);
      case "liq_odds": {
        const side = optEnum(a.side, "side", ["long", "short"] as const);
        const lev = typeof a.leverage === "number" ? a.leverage : Number(a.leverage);
        return side && Number.isFinite(lev) && lev >= 1 && lev <= 200 ? `${symbolOf(a.symbol)} ${Math.round(lev * 10) / 10}x ${side}` : undefined;
      }
      default:
        return undefined;
    }
  } catch {
    return undefined;
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function out(v: unknown, source: string, now: number): ToolOutcome {
  const head = { source, readAt: new Date(now).toISOString() };
  let s = JSON.stringify({ ...head, ...(v as object) });
  if (s.length <= MAX_RESULT_CHARS) return { content: s, isError: false };
  // Too big for one round: drop whole rows from the result's longest list (never cut JSON mid-value),
  // and tell the model how many it is seeing.
  const o: Record<string, unknown> = { ...(v as Record<string, unknown>) };
  const key = Object.keys(o)
    .filter((k) => Array.isArray(o[k]))
    .sort((a, b) => (o[b] as unknown[]).length - (o[a] as unknown[]).length)[0];
  if (key) {
    let list = o[key] as unknown[];
    const all = list.length;
    while (list.length > 1 && s.length > MAX_RESULT_CHARS) {
      list = list.slice(0, Math.max(1, Math.min(list.length - 1, Math.floor((list.length * MAX_RESULT_CHARS) / s.length))));
      o[key] = list;
      if (typeof o.count === "number") o.count = list.length;
      o.trimmed = `Showing the first ${list.length} of ${all}; ask a narrower question for the rest.`;
      s = JSON.stringify({ ...head, ...o });
    }
  }
  if (s.length > MAX_RESULT_CHARS) return { content: JSON.stringify({ ...head, error: "The result was too large to read. Ask a narrower question." }), isError: true };
  return { content: s, isError: false };
}

function leadOf(d: EventDetail): EventCard["lead"] {
  const l = d.impact[0];
  return l ? { symbol: l.symbol, move: l.move, odds20: l.odds20 } : undefined;
}

export async function runTool(name: string, input: unknown, data: AiData, reg: Registry, now: number): Promise<ToolOutcome> {
  try {
    const a = obj(input);
    switch (name) {
      case "list_events": {
        const ahead = optInt(a.days_ahead, "days_ahead", 0, 60, 7);
        const back = optInt(a.days_back, "days_back", 0, 30, 0);
        const cat = optEnum(a.category, "category", CATEGORIES);
        const minImp = optEnum(a.min_impact, "min_impact", IMPACTS) ?? "low";
        const sym = a.symbol === undefined || a.symbol === null || a.symbol === "" ? undefined : symbolOf(a.symbol);
        const limit = optInt(a.limit, "limit", 1, 40, 15);
        const from = back ? now - back * DAY : now - 2 * 3600_000;
        const rank = (i: Impact) => IMPACTS.indexOf(i);
        let rows = (await data.calendar(from, now + ahead * DAY)).filter((r) => rank(r.impact) >= rank(minImp) && (!cat || r.category === cat));
        if (sym) {
          const ms = await data.markets();
          const cls = ms.find((m) => m.symbol === sym)?.assetClass;
          rows = rows.filter((r) => r.moves.symbols.includes(sym) || (cls !== undefined && r.moves.classes.includes(cls)));
        }
        const total = rows.length;
        rows = rows.slice(0, limit);
        for (const r of rows) {
          reg.addEvent(eventCard(r, undefined, undefined));
          reg.addSource(r.source.name, r.source.url);
        }
        return {
          ...out({ count: rows.length, totalMatching: total, events: rows.map((r) => rowFacts(r, now)) }, "Brace calendar (official schedules: Fed, BLS, BEA, Treasury, central banks, company and Phoenix metadata, DefiLlama, EIA, leagues)", now),
          summary: total > rows.length ? `${rows.length} of ${plural(total, "event")}` : plural(rows.length, "event"),
        };
      }
      case "get_event": {
        const id = eventIdOf(a.event_id);
        const d = await data.event(id);
        if (!d) return { content: JSON.stringify({ error: `No event with id ${id}. Use list_events to find ids.` }), isError: true, summary: "no such event" };
        const card = eventCard(d.row, d.crowd?.headline, leadOf(d));
        reg.addEvent(card);
        reg.addSource(d.row.source.name, d.row.source.url);
        reg.addSource(d.crowd?.source, d.crowd?.url);
        reg.addSource("phoenix", "https://phoenix.trade");
        if (d.impact.length) reg.addSource(MODEL_SOURCE, MODEL_HREF);
        if (d.history) reg.addSource("Binance");
        const ms = await data.markets();
        for (const l of d.impact.slice(0, 6)) {
          const m = ms.find((x) => x.symbol === l.symbol);
          if (m) reg.addMarket(m);
        }
        if (d.impact.length && !reg.moves.has(card.id))
          reg.moves.set(card.id, {
            kind: "moves",
            event: { id: card.id, title: card.title, href: card.href },
            rows: d.impact.slice(0, 5).map((l) => ({
              symbol: l.symbol,
              href: marketPath(l.symbol),
              move: l.move,
              odds10: l.odds.filter((o) => o.leverage <= Math.min(10, l.maxLeverage)).at(-1)?.p ?? null,
              odds20: l.odds20,
              safe: l.safe,
              ...(l.maxLeverage < 20 ? { max: l.maxLeverage } : {}),
            })),
          });
        const facts = [d.crowd?.headline ? text(d.crowd.headline, 40) : undefined, d.marketsMoved ? `moves ${plural(d.marketsMoved, "market")}` : undefined].filter(Boolean);
        const res = out(
          {
            event: rowFacts(d.row, now),
            crowd: d.crowd ? crowdFacts(d.crowd) : null,
            phoenix: {
              marketsMoved: d.marketsMoved,
              openInterestMovedUsd: Math.round(d.oiMovedUsd),
              note: "typicalMovePct is the 1-sigma release-minute move; liq odds are isolated positions, worst side, modeled touch probability through the 90-minute window",
              topMarkets: d.impact.slice(0, 10).map((l) => ({
                symbol: l.symbol,
                name: text(l.name, 40),
                page: `/markets/${encodeURIComponent(l.symbol)}`,
                mark: l.mark,
                ...(l.change24h !== null ? { change24hPct: pct(l.change24h) } : {}),
                openInterestUsd: Math.round(l.oiUsd),
                typicalMovePct: pct(l.move),
                liqOddsByLeverage: l.odds.map((o) => ({ leverage: o.leverage, pct: pct(o.p) })),
                ...(l.maxLeverage < 20 ? { liqOddsAtMaxLeveragePct: pct(l.odds20) } : { liqOdds20xPct: pct(l.odds20) }),
                safeLeverageUnder1Pct: l.safe,
                maxLeverage: l.maxLeverage,
              })),
            },
            pastReleases: d.history
              ? {
                  of: text(d.history.noun, 40),
                  source: text(d.history.source, 80),
                  note: "largest move either way in the hour after each release; quiet = the same hour a week earlier",
                  assets: d.history.assets.map((a) => ({
                    asset: a.asset,
                    releases: a.n,
                    medianHourMovePct: pct(a.median),
                    oneInFourPct: pct(a.p75),
                    worstPct: pct(a.max),
                    quietHourMedianPct: pct(a.quietMedian),
                    timesQuiet: Math.round(a.ratio * 10) / 10,
                  })),
                }
              : "not measured for this kind of event",
            receipt: d.receipt ? { page: `/r/${encodeURIComponent(id)}`, note: "what Brace quoted before the release and what happened" } : null,
            sameDay: d.sameDay.slice(0, 6).map((r) => ({ id: r.eventId ?? r.id, title: text(r.title, 80), at: new Date(r.at).toISOString() })),
          },
          "Brace event page (calendar + Polymarket/Hyperliquid + Phoenix markets + Brace odds model)",
          now,
        );
        return { ...res, detail: card.title, ...(facts.length ? { summary: facts.join(" · ") } : {}) };
      }
      case "get_market": {
        const sym = symbolOf(a.symbol);
        const ms = await data.markets();
        const m = ms.find((x) => x.symbol === sym);
        if (!m) {
          const near = ms.filter((x) => x.symbol.startsWith(sym.slice(0, 2))).slice(0, 6).map((x) => x.symbol);
          return { content: JSON.stringify({ error: `No Phoenix market ${sym}.`, ...(near.length ? { didYouMean: near } : {}) }), isError: true, summary: "no such market" };
        }
        reg.addMarket(m);
        if (m.eventRisk) reg.addSource(MODEL_SOURCE, MODEL_HREF);
        const rows = (await data.calendar(now - 2 * 3600_000, now + 14 * DAY)).filter((r) => r.moves.symbols.includes(sym) || r.moves.classes.includes(m.assetClass));
        const upcoming = rows.filter((r) => r.impact !== "low").slice(0, 8);
        for (const r of upcoming) reg.addEvent(eventCard(r, undefined, undefined));
        const facts = [
          m.mark !== null ? `mark ${priceLabel(m.mark)}` : undefined,
          m.change24h !== null ? `${m.change24h >= 0 ? "+" : ""}${(m.change24h * 100).toFixed(1)}% 24h` : undefined,
          plural(upcoming.length, "event") + " ahead",
        ].filter(Boolean);
        return {
          ...out(
            { market: marketFacts(m, true), upcomingEvents: upcoming.map((r) => ({ id: r.eventId ?? r.id, title: text(r.title, 80), page: `/e/${encodeURIComponent(r.eventId ?? r.id)}`, at: new Date(r.at).toISOString(), impact: r.impact })) },
            "Phoenix market data + Brace odds model + Brace calendar",
            now,
          ),
          summary: facts.join(" · "),
        };
      }
      case "list_markets": {
        const cls = optEnum(a.asset_class, "asset_class", ["crypto", "equities", "fx", "commodities"] as const);
        const sort = optEnum(a.sort, "sort", ["open_interest", "volume", "move", "event_risk"] as const) ?? "open_interest";
        const limit = optInt(a.limit, "limit", 1, 25, 10);
        let ms = (await data.markets()).filter((m) => !cls || m.assetClass === cls);
        const key: Record<typeof sort, (m: MarketLike) => number> = {
          open_interest: (m) => m.oiUsd,
          volume: (m) => m.volume24hUsd,
          move: (m) => Math.abs(m.change24h ?? 0),
          event_risk: (m) => (odds20(m) ?? 0) * Math.log10(10 + m.oiUsd),
        };
        ms = [...ms].sort((x, y) => key[sort](y) - key[sort](x)).slice(0, limit);
        for (const m of ms) reg.addMarket(m);
        if (ms.some((m) => m.eventRisk)) reg.addSource(MODEL_SOURCE, MODEL_HREF);
        const top = ms.slice(0, 3).map((m) => m.symbol);
        return {
          ...out({ sort, count: ms.length, markets: ms.map((m) => marketFacts(m)) }, "Phoenix market data + Brace odds model", now),
          summary: ms.length ? `${plural(ms.length, "market")}, led by ${top.join(", ")}` : "no markets",
        };
      }
      case "get_crowd_odds": {
        const key = optEnum(a.key, "key", CROWD_KEYS);
        if (!key) throw new BadInput("key is required");
        const c = await data.crowd(key);
        if (!c) return { ...out({ key, available: false, note: "No enabled prediction market answers this question right now." }, "Jupiter / Polymarket / Hyperliquid", now), summary: "no market answers this now" };
        reg.addSource(c.source, c.url);
        const q = text(c.title, 80);
        const h = text(c.headline, 48);
        return { ...out({ key, ...crowdFacts(c, 10) }, c.source, now), ...(q ? { detail: q } : {}), ...(h ? { summary: h } : {}) };
      }
      case "get_world_markets": {
        const asset = optEnum(a.asset, "asset", ROUND_ASSETS);
        if (!asset) throw new BadInput("asset is required");
        const b = data.world ? await data.world(asset) : null;
        if (!b) return { ...out({ asset, available: false, note: "World's rounds are not available on this deployment right now." }, "World", now), summary: "World is off on this deployment" };
        reg.addSource("world", "https://world.xyz");
        if (b.rounds.length && !reg.world.has(asset))
          reg.world.set(asset, {
            kind: "world",
            asset,
            href: `/trade/${asset}`,
            rounds: b.rounds.slice(0, 3).map((r) => ({
              window: r.windowMin === 60 ? "1 hour" : `${r.windowMin} min`,
              priceToBeat: r.priceToBeat,
              up: r.up,
              upAsk: r.yesAsk,
              downAsk: r.noAsk,
              closesAt: new Date(r.closeTime).toISOString(),
            })),
          });
        const res = out(
          {
            asset,
            venue: "World (world.xyz): trade from Brace's trade page, signed in your own wallet",
            settlement: `Chainlink ${asset}/USD 60-second average; Up wins if the close is at or above the open`,
            rounds: b.rounds.map((r) => ({
              window: r.windowMin === 60 ? "1 hour" : `${r.windowMin} minutes`,
              priceToBeat: r.priceToBeat,
              upPct: r.up === null ? null : pct(r.up),
              upAskCents: r.yesAsk === null ? null : Math.round(r.yesAsk * 100),
              downAskCents: r.noAsk === null ? null : Math.round(r.noAsk * 100),
              closesAt: new Date(r.closeTime).toISOString(),
              secondsLeft: Math.max(0, Math.round((r.closeTime - now) / 1000)),
              page: `/trade/${asset}`,
            })),
          },
          "World (api.world.xyz)",
          now,
        );
        return { ...res, summary: b.rounds.length ? `${plural(b.rounds.length, "open round")}` : "no open rounds" };
      }
      case "liq_odds": {
        const sym = symbolOf(a.symbol);
        const side = optEnum(a.side, "side", ["long", "short"] as const);
        if (!side) throw new BadInput("side is required");
        const lev = typeof a.leverage === "number" ? a.leverage : Number(a.leverage);
        if (!Number.isFinite(lev) || lev < 1 || lev > 200) throw new BadInput("leverage must be between 1 and 200");
        const eventId = a.event_id === undefined || a.event_id === null || a.event_id === "" ? undefined : eventIdOf(a.event_id);
        const r = await data.odds({ symbol: sym, side, leverage: lev, ...(eventId ? { eventId } : {}) });
        if ("error" in r) return { content: JSON.stringify(r), isError: true, summary: "no such market or event" };
        const ms = await data.markets();
        const m = ms.find((x) => x.symbol === sym);
        if (m) reg.addMarket(m);
        reg.addSource(MODEL_SOURCE, MODEL_HREF);
        const evTitle = r.event ? (text(r.event.title, 80) ?? "the event") : null;
        if (reg.odds.length < 6)
          reg.odds.push({
            kind: "odds",
            symbol: r.symbol,
            href: marketPath(r.symbol),
            side: r.side,
            asked: r.leverage,
            leverage: r.usedLeverage,
            distance: r.distance,
            withEvent: r.withEvent,
            quiet: r.quiet,
            event: r.event ? { id: r.event.id, title: evTitle!, href: eventPath({ id: r.event.id }), at: new Date(r.event.at).toISOString() } : null,
          });
        const res = out(
          {
            position: { symbol: r.symbol, side: r.side, leverageAsked: r.leverage, leverageUsed: r.usedLeverage, marginMode: "isolated" },
            maintenanceMarginRatePct: pct(r.maintenanceRate),
            moveToLiquidationPct: pct(r.distance),
            event: r.event ? { id: r.event.id, title: text(r.event.title, 80), page: `/e/${encodeURIComponent(r.event.id)}`, at: new Date(r.event.at).toISOString() } : null,
            liqOddsThroughReleaseWindowPct: pct(r.withEvent),
            liqOddsSameWindowQuietDayPct: pct(r.quiet),
            model: {
              annualVolPct: pct(r.inputs.annualVol),
              releaseJump1SigmaPct: pct(r.inputs.jumpSd),
              windowMinutes: r.inputs.windowMinutes,
              method: "closed-form first passage with a release jump; touch, not finish",
            },
          },
          "Brace odds model (lib/odds) with Phoenix margin tiers",
          now,
        );
        return {
          ...res,
          detail: `${r.symbol} ${r.usedLeverage}x ${r.side}`,
          summary: evTitle ? `${pctLabel(r.withEvent)} through ${evTitle}` : `${pctLabel(r.quiet)} in a quiet window`,
        };
      }
      case "my_positions": {
        const b = await data.book();
        if (!b) return { ...out({ signedIn: false, note: "No wallet is saved on this device. The user can sign in or paste an address on Portfolio." }, "Brace", now), summary: "not signed in" };
        const ms = await data.markets();
        for (const p of b.positions) {
          const m = ms.find((x) => x.symbol === p.symbol);
          if (m) reg.addMarket(m);
        }
        reg.addSource("phoenix", "https://phoenix.trade");
        if (b.positions.some((p) => p.next)) reg.addSource(MODEL_SOURCE, MODEL_HREF);
        const res = out(
          {
            signedIn: true,
            wallet: `${b.address.slice(0, 4)}…${b.address.slice(-4)}`,
            ...(b.equityUsd !== null ? { equityUsd: Math.round(b.equityUsd) } : {}),
            positions: b.positions.slice(0, 25).map((p) => ({
              symbol: p.symbol,
              side: p.side,
              size: p.size,
              notionalUsd: Math.round(p.notionalUsd),
              entryPrice: p.entryPrice,
              markPrice: p.markPrice,
              leverage: Math.round(p.leverage * 10) / 10,
              marginMode: p.marginMode,
              unrealizedPnlUsd: Math.round(p.unrealizedPnlUsd * 100) / 100,
              ...(p.liquidationPrice !== null ? { liquidationPrice: p.liquidationPrice } : {}),
              moveToLiquidationPct: pct(p.distanceToLiq),
              nextEvent: p.next
                ? { id: p.next.id, title: text(p.next.title, 80), at: new Date(p.next.at).toISOString(), liqOddsPct: pct(p.next.withEvent), quietDayPct: pct(p.next.quiet) }
                : null,
            })),
            portfolioPage: "/portfolio",
          },
          "Phoenix trader state (public, read-only) + Brace odds model",
          now,
        );
        return { ...res, summary: b.positions.length ? plural(b.positions.length, "open position") : "no open positions" };
      }
      default:
        return { content: JSON.stringify({ error: `Unknown tool ${name}.` }), isError: true, summary: "unknown read" };
    }
  } catch (err) {
    if (err instanceof BadInput) return { content: JSON.stringify({ error: `Invalid input: ${err.message}` }), isError: true, summary: "invalid input" };
    return { content: JSON.stringify({ error: "That data source did not answer. Say the number is unavailable rather than guessing." }), isError: true, summary: "the source did not answer" };
  }
}
