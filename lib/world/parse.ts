/**
 * Parsers from World's documented JSON (Metadata and Order OpenAPI specs) to
 * Brace's small shapes. Pure; every field is read defensively because prices
 * arrive as nullable decimal strings, amounts as integer strings and
 * timestamps as Unix seconds.
 */
import { CASH_MINT, TOKEN_DECIMALS, worldEventUrl, worldMarketUrl } from "./config";
import { rulesOf } from "./market";
import type { WorldEvent, WorldHistory, WorldMarket, WorldPosition } from "./types";

type Raw = Record<string, unknown>;

const isObj = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** A number from a number or numeric string; null for null, "", junk or non-finite. */
export function numOrNull(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
const num = (v: unknown) => numOrNull(v) ?? 0;

/** A probability, kept only inside (0, 1): 0 and 1 mean "no quote" on a live book. */
function prob(v: unknown): number | null {
  const n = numOrNull(v);
  return n !== null && n > 0 && n < 1 ? n : null;
}

/** Display mid of a binary market: the YES mid, else whichever side is quoted. */
export function midOf(m: Pick<WorldMarket, "yesBid" | "yesAsk" | "noBid" | "noAsk">): number | null {
  if (m.yesBid !== null && m.yesAsk !== null) return (m.yesBid + m.yesAsk) / 2;
  if (m.noBid !== null && m.noAsk !== null) return 1 - (m.noBid + m.noAsk) / 2;
  return m.yesAsk ?? m.yesBid ?? (m.noBid !== null ? 1 - m.noBid : m.noAsk !== null ? 1 - m.noAsk : null);
}

const secToMs = (v: unknown) => {
  const n = numOrNull(v);
  return n !== null && n > 0 ? n * 1000 : 0;
};

/**
 * Volume and open interest: 6-decimal base units (docs.world.xyz, Units and
 * Precision), so 15_147_104_762 is $15,147. Prefer the fixed-point string
 * (exact), fall back to the integer field.
 */
const amount = (fp: unknown, int: unknown) => (numOrNull(fp) ?? num(int)) / TOKEN_DECIMALS;

export function parseMarket(m: unknown): WorldMarket {
  if (!isObj(m)) throw new Error("market is not an object");
  const ticker = str(m.ticker);
  if (!ticker) throw new Error("market has no ticker");
  const accounts = isObj(m.accounts) ? m.accounts : {};
  const meta = isObj(m.metadata) ? m.metadata : {};
  const cash = isObj(accounts[CASH_MINT]) ? (accounts[CASH_MINT] as Raw) : null;
  const yesBid = prob(m.yesBid);
  const yesAsk = prob(m.yesAsk);
  const noBid = prob(m.noBid);
  const noAsk = prob(m.noAsk);
  const out: WorldMarket = {
    ticker,
    eventTicker: str(m.eventTicker),
    title: str(m.title),
    // World's Fed brackets carry a bare "Yes"/"No" subtitle and the bracket in `title` ("25 bps decrease").
    label: named(m.yesSubTitle, "yes") || str(m.subtitle) || str(m.title) || "Yes",
    noLabel: named(m.noSubTitle, "no") || "No",
    status: str(m.status),
    yesBid,
    yesAsk,
    noBid,
    noAsk,
    prob: null,
    volumeUsd: amount(m.volumeFp, m.volume),
    openInterestUsd: amount(m.openInterestFp, m.openInterest),
    openTime: secToMs(m.openTime),
    closeTime: secToMs(m.closeTime),
    yesMint: cash && str(cash.yesMint) ? str(cash.yesMint) : null,
    noMint: cash && str(cash.noMint) ? str(cash.noMint) : null,
    url: worldMarketUrl(ticker),
    openPrice: chainlinkUsd(meta.open_price),
    closePrice: chainlinkUsd(meta.close_price),
    result: str(m.result).toLowerCase(),
    rules: rulesOf(m),
  };
  out.prob = midOf(out);
  return out;
}

/** A side's subtitle unless it only says "Yes"/"No". */
const named = (v: unknown, bare: string) => {
  const t = str(v).trim();
  return t.toLowerCase() === bare ? "" : t;
};

/** Up/Down prices arrive in billionths of a cent (1e-11 USD); null until published. */
export function chainlinkUsd(v: unknown): number | null {
  const n = numOrNull(v);
  return n !== null && n > 0 ? n / 1e11 : null;
}

function settlementSources(v: unknown): { name: string; url: string }[] {
  return Array.isArray(v) ? v.filter(isObj).map((s) => ({ name: str(s.name), url: str(s.url) })).filter((s) => s.name) : [];
}

/**
 * Order macro outcome labels dovish → hawkish ("cut 50+" … "no change" …
 * "50+ bps increase"); anything unrecognised keeps its listed order at 0.
 */
export function hawkishRank(label: string): number {
  const l = label.toLowerCase();
  const bp = Number(/(\d+)\s*\+?\s*(bp|bps|basis)/.exec(l)?.[1] ?? 25);
  const more = /\+|or more|more than|above|at least/.test(l);
  if (/\b(cut|decrease|lower)/.test(l)) return -(bp + (more ? 0.5 : 0));
  if (/\b(hike|increase|raise)/.test(l)) return bp + (more ? 0.5 : 0);
  if (/\b(hold|no change|maintain|unchanged|pause)/.test(l)) return 0;
  return 0;
}

export function parseEvent(raw: unknown, opts: { order?: "hawkish" | "listed" } = {}): WorldEvent {
  if (!isObj(raw)) throw new Error("event is not an object");
  // GET /event/{ticker} answers with the event itself; tolerate an { event } envelope.
  const e = isObj(raw.event) && !raw.ticker ? (raw.event as Raw) : raw;
  const ticker = str(e.ticker);
  if (!ticker) throw new Error("event has no ticker");
  let markets = Array.isArray(e.markets) ? e.markets.map(parseMarket) : [];
  if (opts.order !== "listed") {
    const ranked = markets.map((m, i) => ({ m, i, r: hawkishRank(m.label) }));
    if (ranked.some((x) => x.r !== 0)) markets = ranked.sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.m);
  }
  const strike = numOrNull(e.strikeDate);
  return {
    ticker,
    seriesTicker: str(e.seriesTicker),
    title: str(e.title),
    subtitle: str(e.subtitle),
    strikeAt: strike && strike > 0 ? strike * 1000 : null,
    mutuallyExclusive: e.mutuallyExclusive === true,
    volumeUsd: amount(e.volumeFp, e.volume) || markets.reduce((a, m) => a + m.volumeUsd, 0),
    openInterestUsd: amount(e.openInterestFp, e.openInterest) || markets.reduce((a, m) => a + m.openInterestUsd, 0),
    trades24h: numOrNull(e.trades24h),
    settlementSources: settlementSources(e.settlementSources),
    strikePeriod: isObj(e.metadata) && str(e.metadata.strike_period) ? str(e.metadata.strike_period) : null,
    markets,
    url: worldEventUrl(ticker),
  };
}

export function parseEvents(raw: unknown): WorldEvent[] {
  if (!isObj(raw) || !Array.isArray(raw.events)) throw new Error("expected events[]");
  return raw.events.map((e) => parseEvent(e, { order: "listed" }));
}

/** GET /event/{ticker}/percentage-history → one YES-probability line per market. */
export function parseEventHistory(raw: unknown): WorldHistory {
  if (!isObj(raw) || !Array.isArray(raw.markets)) throw new Error("expected markets[]");
  return {
    eventTicker: str(raw.eventTicker),
    series: raw.markets.filter(isObj).map((m) => ({
      ticker: str(m.ticker),
      points: (Array.isArray(m.points) ? m.points : [])
        .filter(isObj)
        .map((pt) => ({ t: num(pt.ts) * 1000, p: num(pt.percentage) }))
        .filter((pt) => pt.t > 0 && pt.p >= 0 && pt.p <= 1),
    })),
  };
}

/** GET /market/{ticker}/orderbook: World publishes the top of book, one level per side. */
export interface TopOfBook {
  status: string;
  yes: { ask: number | null; askQty: number | null; bid: number | null; bidQty: number | null } | null;
  no: { ask: number | null; askQty: number | null; bid: number | null; bidQty: number | null } | null;
}

export function parseOrderbook(raw: unknown): TopOfBook {
  if (!isObj(raw)) throw new Error("orderbook is not an object");
  const side = (s: unknown) =>
    isObj(s) ? { ask: prob(s.ask), askQty: numOrNull(s.askQty), bid: prob(s.bid), bidQty: numOrNull(s.bidQty) } : null;
  return { status: str(raw.status), yes: side(raw.yes), no: side(raw.no) };
}

export function parsePositions(raw: unknown): WorldPosition[] {
  if (!isObj(raw) || !Array.isArray(raw.positions)) throw new Error("expected positions[]");
  const out: WorldPosition[] = [];
  for (const p of raw.positions) {
    if (!isObj(p)) continue;
    const contracts = num(p.size) / TOKEN_DECIMALS;
    if (!(contracts > 0)) continue;
    const ticker = str(p.marketTicker);
    const money = (v: unknown) => {
      const n = numOrNull(v);
      return n === null ? null : n / TOKEN_DECIMALS;
    };
    out.push({
      marketTicker: ticker,
      eventTicker: str(p.eventTicker),
      title: str(p.marketTitle),
      shortTitle: str(p.shortTitle),
      outcome: str(p.outcome).toLowerCase() === "no" ? "no" : "yes",
      outcomeMint: str(p.outcomeMint),
      contracts,
      avgEntry: num(p.avgEntryPrice),
      costUsd: num(p.costBasisUsd) / TOKEN_DECIMALS,
      mark: numOrNull(p.markPrice),
      valueUsd: money(p.marketValueUsd),
      pnlUsd: money(p.unrealizedPnlUsd),
      pnlPct: numOrNull(p.unrealizedPnlPercent),
      status: str(p.status),
      url: worldMarketUrl(ticker),
    });
  }
  return out;
}

/** GET /order (Order API) response, amounts converted from 6-decimal base units. */
export interface OrderQuote {
  inAmount: number;
  outAmount: number;
  minOutAmount: number;
  priceImpactPct: number;
  slippageBps: number;
  contextSlot: number;
  executionMode: string;
  transaction: string | null;
  lastValidBlockHeight: number | null;
}

export function parseOrder(raw: unknown, inDecimals = TOKEN_DECIMALS): OrderQuote {
  if (!isObj(raw)) throw new Error("order is not an object");
  const inAmount = num(raw.inAmount) / inDecimals;
  const outAmount = num(raw.outAmount) / TOKEN_DECIMALS;
  if (!(outAmount > 0)) throw new Error("order has no outAmount");
  return {
    inAmount,
    outAmount,
    minOutAmount: num(raw.minOutAmount ?? raw.otherAmountThreshold) / TOKEN_DECIMALS,
    priceImpactPct: num(raw.priceImpactPct),
    slippageBps: num(raw.slippageBps),
    contextSlot: num(raw.contextSlot),
    executionMode: str(raw.executionMode),
    transaction: str(raw.transaction) || null,
    lastValidBlockHeight: numOrNull(raw.lastValidBlockHeight),
  };
}

/** World error bodies: Metadata { code, msg }, Order { code, msg, ...fields }. */
export function parseError(text: string): { code: string; msg: string } {
  try {
    const o = JSON.parse(text) as unknown;
    if (isObj(o)) return { code: str(o.code) || "unknown", msg: str(o.msg) || str(o.message) || str(o.error) };
  } catch {
    /* not JSON */
  }
  return { code: "unknown", msg: text.slice(0, 200) };
}
