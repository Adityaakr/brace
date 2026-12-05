/**
 * World (world.xyz): Solana-native prediction markets settled in CASH.
 * Built against the documented API (docs.world.xyz, read 2026-12-03):
 *   Metadata  https://api.world.xyz/api/v1/{events,markets,market/{t}/orderbook}
 *   Order     https://quote-api.world.xyz/order  → unsigned tx for the user's wallet
 *   Lander    https://lander.world.xyz           → sendTransaction (adds World's signature)
 * Every request carries `x-api-key: WORLD_API_KEY`.
 *
 * States:
 *   no key, BRACE_WORLD unset  → disabled
 *   BRACE_WORLD=1, no key      → fixture: recorded sample markets, never executable
 *   WORLD_API_KEY set          → live, executable in-app where the gate allows (BRACE_WORLD=0 turns it off)
 *
 * The Fed Hedge and the hourly Floor on the ticket use lib/world (the
 * dedicated client behind /api/world/*); this provider keeps World in the
 * venue-agnostic quote engine.
 *
 * World lists no price ladders, so it offers no Floor; it offers macro outcome
 * markets (Hedge) when it lists them, and crypto Up/Down windows.
 */
import { HttpClient } from "../http";
import type { Meter } from "../metrics";
import type { BookLevel, Contract, Orderbook, PriceLadder, Ticket, VenueStatus } from "../types";
import type { EventContracts, ExecuteContext, ExecutionPlan, SlateEventRef, VenueProvider } from "../venue";
import { WORLD_FIXTURE_EVENTS } from "./fixtures";

export const WORLD_API = "https://api.world.xyz";
export const WORLD_ORDER_API = "https://quote-api.world.xyz";
export const WORLD_LANDER = "https://lander.world.xyz";
export const CASH_MINT = "CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH";
const CASH_DECIMALS = 1_000_000;

/** Default dynamic platform fee scale (k = 0.010) Brace adds on routed buys, when a fee account is configured. */
const DEFAULT_FEE_SCALE = 10;

type Raw = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};

/** Keyword match from slate event kind to World event titles. */
const KIND_WORDS: Partial<Record<SlateEventRef["kind"], RegExp>> = {
  fomc: /\b(fed|fomc|federal reserve|rate decision)\b/i,
  "fomc-presser": /\b(fed|fomc|federal reserve|rate decision)\b/i,
  cpi: /\b(cpi|inflation)\b/i,
  jobs: /\b(jobs|payrolls|nonfarm|nfp)\b/i,
};

export function parseWorldMarket(m: Raw): Contract {
  const accounts = (m.accounts as Record<string, { yesMint?: string; noMint?: string }> | undefined)?.[CASH_MINT];
  const yesBid = num(m.yesBid);
  const yesAsk = num(m.yesAsk);
  const noBid = num(m.noBid);
  const noAsk = num(m.noAsk);
  const eventTicker = str(m.eventTicker);
  return {
    venue: "world",
    ticker: str(m.ticker),
    eventTicker,
    seriesTicker: eventTicker.split("-")[0] ?? eventTicker,
    title: str(m.title),
    yesLabel: str(m.yesSubTitle) || "Yes",
    noLabel: str(m.noSubTitle) || "No",
    yesBid,
    yesAsk,
    yesAskSize: 0,
    noBid,
    noAsk,
    lastPrice: yesBid && yesAsk ? (yesBid + yesAsk) / 2 : yesAsk || yesBid,
    // *Fp twins are World's exact fixed-point strings; prefer them.
    volume: num(m.volumeFp) || num(m.volume),
    openInterest: num(m.openInterestFp) || num(m.openInterest),
    openTime: num(m.openTime) * 1000,
    closeTime: num(m.closeTime) * 1000,
    status: str(m.status),
    strike: { type: "custom", floor: null, cap: null },
    url: `https://world.xyz/market/${encodeURIComponent(str(m.ticker))}`,
    mints: accounts?.yesMint && accounts?.noMint ? { yes: accounts.yesMint, no: accounts.noMint } : undefined,
  };
}

export interface WorldEvent {
  ticker: string;
  seriesTicker: string;
  title: string;
  strikeDate: number;
  category: string;
  tags: string[];
  markets: Contract[];
}

export function parseWorldEvents(raw: unknown): WorldEvent[] {
  const o = raw as Raw;
  if (!o || !Array.isArray(o.events)) throw new Error("expected events[]");
  return (o.events as Raw[]).map((e) => ({
    ticker: str(e.ticker),
    seriesTicker: str(e.seriesTicker),
    title: str(e.title),
    strikeDate: num(e.strikeDate) * 1000,
    category: str(e.category),
    tags: Array.isArray(e.tags) ? (e.tags as string[]) : [],
    markets: Array.isArray(e.markets) ? (e.markets as Raw[]).map(parseWorldMarket) : [],
  }));
}

/** World publishes top of book only: one level per side. */
export function parseWorldOrderbook(raw: unknown, ticker: string, asOf: number): Orderbook {
  const o = raw as Raw;
  const side = (s: unknown): BookLevel[] => {
    const snap = s as Raw | null;
    if (!snap) return [];
    const price = num(snap.ask);
    const size = num(snap.askQty);
    return price > 0 && price < 1 && size > 0 ? [{ price, size }] : [];
  };
  return { venue: "world", marketTicker: ticker, yesAsks: side(o.yes), noAsks: side(o.no), asOf };
}

export interface WorldOptions {
  apiKey?: string | null;
  enabled?: boolean;
  feeAccount?: string | null;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export class WorldProvider implements VenueProvider {
  readonly id = "world" as const;
  readonly http: HttpClient;
  private readonly apiKey: string | null;
  private readonly enabled: boolean;
  private readonly feeAccount: string | null;
  private readonly now: () => number;

  constructor(opts: WorldOptions = {}) {
    this.apiKey = opts.apiKey ?? null;
    this.enabled = opts.enabled ?? false;
    this.feeAccount = opts.feeAccount ?? null;
    this.now = opts.now ?? Date.now;
    this.http = new HttpClient({ host: "world", fetchImpl: opts.fetchImpl, now: this.now, timeoutMs: 5000 });
  }

  get mode(): "live" | "fixture" | "disabled" {
    if (!this.enabled) return "disabled";
    return this.apiKey ? "live" : "fixture";
  }

  status(): VenueStatus {
    const mode = this.mode;
    if (mode === "disabled")
      return { venue: "world", state: "disabled", execution: "none", note: "World is switched off (set BRACE_WORLD=1)." };
    if (mode === "fixture")
      return {
        venue: "world",
        state: "fixture",
        execution: "none",
        note: "World API key pending: showing recorded sample markets. Nothing here can be bought.",
      };
    if (this.http.down)
      return { venue: "world", state: "down", execution: "in-app", note: "World is not answering right now." };
    return { venue: "world", state: "live", execution: "in-app", note: "Live World markets, signed in your own wallet." };
  }

  private headers(): Record<string, string> {
    return this.apiKey ? { "x-api-key": this.apiKey } : {};
  }

  private fixture: { hour: number; events: WorldEvent[] } | null = null;

  private fixtureEvents(): WorldEvent[] {
    const hour = Math.floor(this.now() / 3_600_000);
    if (this.fixture?.hour !== hour) this.fixture = { hour, events: parseWorldEvents(WORLD_FIXTURE_EVENTS(this.now())) };
    return this.fixture.events;
  }

  private async activeEvents(meter?: Meter): Promise<WorldEvent[]> {
    if (this.mode === "fixture") return this.fixtureEvents();
    if (this.mode === "disabled") return [];
    return this.http.json({
      url: `${WORLD_API}/api/v1/events?status=active&withNestedMarkets=true&limit=200`,
      headers: this.headers(),
      ttlMs: 20_000,
      staleMs: 10 * 60_000,
      parse: parseWorldEvents,
      meter,
    });
  }

  async eventContracts(ev: SlateEventRef, meter?: Meter): Promise<EventContracts | null> {
    const words = KIND_WORDS[ev.kind];
    if (!words) return null;
    const events = await this.activeEvents(meter);
    const match = events.find(
      (e) =>
        words.test(e.title) &&
        e.markets.length > 1 &&
        e.markets.some((m) => m.closeTime >= ev.releaseAt - 36 * 3_600_000 && m.closeTime <= ev.releaseAt + 3 * 3_600_000),
    );
    if (!match) return null;
    return {
      venue: "world",
      eventTicker: match.ticker,
      title: match.title,
      shape: "categorical",
      contracts: [...match.markets].sort((a, b) => hawkishLabel(a.yesLabel) - hawkishLabel(b.yesLabel)),
      unit: null,
      url: `https://world.xyz/event/${encodeURIComponent(match.ticker)}`,
    };
  }

  async priceLadder(): Promise<PriceLadder | null> {
    return null; // World lists no strike ladders.
  }

  async touchContracts(): Promise<Contract[]> {
    return [];
  }

  /** The Up/Down window for `asset` that contains `at` (e.g. the hour of the release). */
  async windowContract(asset: string, at: number, meter?: Meter): Promise<Contract | null> {
    const events = await this.activeEvents(meter);
    const series = new RegExp(`^WX${asset}(15|60)M$`);
    const windows = events
      .filter((e) => series.test(e.seriesTicker))
      .flatMap((e) => e.markets)
      .filter((m) => m.openTime <= at && m.closeTime >= at);
    // Prefer the longer (60m) window: it holds the whole reaction.
    return windows.sort((a, b) => b.closeTime - b.openTime - (a.closeTime - a.openTime))[0] ?? null;
  }

  async orderbook(ticker: string, meter?: Meter): Promise<Orderbook> {
    if (this.mode === "fixture") {
      const m = this.fixtureEvents()
        .flatMap((e) => e.markets)
        .find((x) => x.ticker === ticker);
      return {
        venue: "world",
        marketTicker: ticker,
        yesAsks: m ? [{ price: m.yesAsk, size: 2_000 }] : [],
        noAsks: m ? [{ price: m.noAsk, size: 2_000 }] : [],
        asOf: this.now(),
      };
    }
    const asOf = this.now();
    return this.http.json({
      url: `${WORLD_API}/api/v1/market/${encodeURIComponent(ticker)}/orderbook`,
      headers: this.headers(),
      ttlMs: 3_000,
      staleMs: 30_000,
      parse: (raw) => parseWorldOrderbook(raw, ticker, asOf),
      meter,
    });
  }

  /** World charges no protocol taker fee beyond price impact; Brace's optional platform fee k·p·(1−p)·c. */
  takerFee(fills: BookLevel[]): number {
    if (!this.feeAccount) return 0;
    const k = DEFAULT_FEE_SCALE / 1000;
    let fee = 0;
    for (const f of fills) fee += k * f.price * (1 - f.price) * f.size;
    return Math.ceil(fee * 100) / 100;
  }

  async prepareExecution(ticket: Ticket, ctx: ExecuteContext): Promise<ExecutionPlan> {
    if (this.mode !== "live") throw new Error("World is not live; nothing can be bought.");
    if (!ctx.wallet) throw new Error("Connect a wallet to buy on World.");
    const events = await this.activeEvents(ctx.meter);
    const markets = new Map(events.flatMap((e) => e.markets).map((m) => [m.ticker, m]));
    const transactions: { leg: string; base64: string; lastValidBlockHeight: number | null }[] = [];
    for (const leg of ticket.legs) {
      const m = markets.get(leg.marketTicker);
      const mint = leg.side === "yes" ? m?.mints?.yes : m?.mints?.no;
      if (!mint) throw new Error(`World market ${leg.marketTicker} has no ${leg.side} mint.`);
      // Spend at most contracts × (worst quoted price + slippage), in CASH base units.
      const maxPrice = Math.min(0.99, leg.worstPrice + ctx.slippageBps / 10_000);
      const amount = Math.ceil(leg.contracts * maxPrice * CASH_DECIMALS);
      const params = new URLSearchParams({
        userPublicKey: ctx.wallet,
        inputMint: CASH_MINT,
        outputMint: mint,
        amount: String(amount),
        slippageBps: String(ctx.slippageBps),
        dynamicComputeUnitLimit: "true",
        transactionVersion: "v0",
      });
      if (this.feeAccount) {
        params.set("platformFeeScale", String(DEFAULT_FEE_SCALE));
        params.set("feeAccount", this.feeAccount);
      }
      const order = await this.http.json({
        url: `${WORLD_ORDER_API}/order?${params}`,
        headers: this.headers(),
        ttlMs: 0,
        parse: (raw) => {
          const o = raw as Raw;
          if (!str(o.transaction)) throw new Error("order response has no transaction");
          return { base64: str(o.transaction), lastValidBlockHeight: num(o.lastValidBlockHeight) || null };
        },
        meter: ctx.meter,
      });
      transactions.push({ leg: leg.marketTicker, ...order });
    }
    return { mode: "sign", venue: "world", transactions };
  }

  /** Forward a user-signed transaction to Lander, which adds World's signature and lands it. */
  async submit(signedBase64: string, meter?: Meter): Promise<string> {
    if (this.mode !== "live") throw new Error("World is not live.");
    return this.http.json({
      url: WORLD_LANDER,
      method: "POST",
      headers: this.headers(),
      body: {
        jsonrpc: "2.0",
        id: 1,
        method: "sendTransaction",
        // World's docs: skip preflight (state moves before landing); Lander adds World's signature.
        params: [signedBase64, { encoding: "base64", skipPreflight: true, maxRetries: 2 }],
      },
      ttlMs: 0,
      parse: (raw) => {
        const o = raw as Raw;
        if (o.error) throw new Error(JSON.stringify(o.error).slice(0, 200));
        const sig = str(o.result);
        if (!sig) throw new Error("Lander returned no signature");
        return sig;
      },
      meter,
    });
  }
}

/** Order outcome labels dovish → hawkish for World macro events. */
export function hawkishLabel(label: string): number {
  const l = label.toLowerCase();
  const bp = Number(/(\d+)\s*bp/.exec(l)?.[1] ?? 25);
  if (/cut/.test(l)) return /more|>|\+/.test(l) ? -bp * 2 : -bp;
  if (/hike|raise/.test(l)) return /more|>|\+/.test(l) ? bp * 2 : bp;
  if (/hold|no change|maintain|unchanged/.test(l)) return 0;
  return 0;
}
