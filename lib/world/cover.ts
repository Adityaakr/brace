/**
 * Hedge and Floor quotes on World, for the ticket and Fix my odds.
 *
 *   Hedge: buy the Fed bracket that hurts the position (YES on "50+ bps
 *          increase" for a long, "No change" for a short) on World's event
 *          market, e.g. WXFEDTARGET-26DEC. Pays on the decision, not the price.
 *   Floor: buy the hourly Down round (Up for a short) of the perp's asset
 *          (WXSOL60M, WXBTC60M, …) for the hour that holds the release.
 *
 * Both are sized to pay the margin at risk if they win, capped at what the
 * top of World's book shows, and priced on World's Order API in USDC. With a
 * wallet the same call returns the unsigned transaction to sign; World's
 * Lander then adds its signature (lib/world/client.ts).
 *
 * Server only (reads the key through the client).
 */
import { STATIC_ROWS } from "@/lib/calendar/calendar";
import { gate, isRestricted } from "@/lib/markets/geo";
import { Meter } from "@/lib/markets/metrics";
import type { Who } from "@/lib/markets/service";
import { worldEventUrl, worldMarketUrl } from "./config";
import { priceFromSubtitle, roundAsset } from "./updown";
import { WorldError, type WorldClient } from "./client";
import { pickRound, updownAsset, updownSeries, worldEventFor, WORLD_CRYPTO_URL } from "./events";
import { bracketOptions, defaultBracket, QUOTE_TTL_MS, sizeCover } from "./hedge";
import type { WorldCoverQuote, WorldCoverRefusal, WorldCoverRequest, WorldCoverResult, WorldMarket } from "./types";

export interface CoverOptions {
  now?: number;
  meter?: Meter;
  /** Release time when the event is not on the static calendar (tests, earnings). */
  releaseAt?: number;
}

/** Release time of a Brace event from the static calendar; null when unknown. */
export function releaseAtOf(eventId: string): number | null {
  const row = STATIC_ROWS.find((r) => r.id === eventId || r.eventId === eventId);
  return row && row.timeKnown ? row.at : null;
}

const fmtEtTime = (ms: number) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).format(ms);

export async function worldCover(req: WorldCoverRequest, who: Who, client: WorldClient, opts: CoverOptions = {}): Promise<WorldCoverResult> {
  const now = opts.now ?? Date.now();
  const meter = opts.meter ?? new Meter();
  const base = { kind: req.kind, eventId: req.eventId };

  // Restricted IP or residence: no quote and no link, as World's terms require.
  const restrictedBy = [who.ipCountry, who.attestedCountry].find((c) => c && isRestricted("world", c));
  if (restrictedBy) {
    return { ...base, state: "restricted", reason: "World isn't available in your region, so Brace doesn't offer its hedges here.", fallback: null };
  }

  let target: Target;
  try {
    target = await resolveTarget(req, client, now, meter, opts.releaseAt);
  } catch (err) {
    return refusal(req, err);
  }
  if ("refusal" in target) return target.refusal;
  const { market, side, pays, eventTicker, url, options } = target;

  const ask = side === "yes" ? market.yesAsk : market.noAsk;
  if (ask === null) {
    return { ...base, state: "no-market", reason: "Nobody is offering this outcome on World right now.", fallback: { url, label: "Open on World" }, options };
  }
  // The top of World's book bounds the size; a failed read only drops the cap.
  let maxContracts: number | null = null;
  try {
    const book = await client.orderbook(market.ticker, meter);
    const top = side === "yes" ? book.yes : book.no;
    maxContracts = top?.askQty ?? null;
  } catch {
    maxContracts = null;
  }
  // The market view's ticket sizes by spend: World's AMM prices any size, so the top of book is not a cap.
  const size = req.spendUsd !== undefined ? { spendUsd: req.spendUsd, contracts: req.spendUsd / ask, capped: false } : sizeCover(req.payoutUsd, ask, maxContracts);
  if (!size) {
    return { ...base, state: "no-market", reason: "World's book is empty at this size.", fallback: { url, label: "Open on World" }, options };
  }
  const mint = side === "yes" ? market.yesMint : market.noMint;
  if (!mint) return { ...base, state: "no-market", reason: "This World market is not open on-chain yet.", fallback: { url, label: "Open on World" }, options };

  try {
    const order = await client.order(
      { outputMint: mint, spendUsd: size.spendUsd, userPublicKey: req.wallet, slippageBps: req.slippageBps ?? 100 },
      meter,
    );
    const g = gate({ venue: "world", venueState: client.down ? "down" : "live", execution: "in-app", ipCountry: who.ipCountry, attestedCountry: who.attestedCountry });
    const needsAttest = !g.allowed && !who.attestedCountry && !!who.ipCountry && g.reasons.length === 1;
    const quote: WorldCoverQuote = {
      state: "ok",
      ...base,
      eventTicker,
      marketTicker: market.ticker,
      pays,
      side,
      options,
      payUsd: round2(order.inAmount),
      getUsd: round2(order.outAmount),
      contracts: order.outAmount,
      price: order.outAmount > 0 ? order.inAmount / order.outAmount : ask,
      maxContracts,
      capped: size.capped,
      wantedUsd: round2(req.payoutUsd),
      priceImpactPct: order.priceImpactPct,
      slippageBps: order.slippageBps,
      quotedAt: now,
      staleAt: now + QUOTE_TTL_MS,
      transaction: req.wallet ? order.transaction : null,
      lastValidBlockHeight: req.wallet ? order.lastValidBlockHeight : null,
      url,
      executable: g.allowed,
      blockedReason: g.allowed ? null : (g.reasons[0] ?? "Buying is not available here."),
      needsAttest,
    };
    return quote;
  } catch (err) {
    return refusal(req, err, { url, label: "Open on World" }, options);
  }
}

type Target =
  | { refusal: WorldCoverRefusal }
  | {
      market: WorldMarket;
      side: "yes" | "no";
      pays: string;
      eventTicker: string;
      url: string;
      options: { ticker: string; label: string; prob: number | null }[];
    };

async function resolveTarget(req: WorldCoverRequest, client: WorldClient, now: number, meter: Meter, releaseAtHint?: number): Promise<Target> {
  const base = { kind: req.kind, eventId: req.eventId };
  if (req.kind === "hedge") {
    const link = worldEventFor(req.eventId);
    if (!link) {
      return { refusal: { ...base, state: "no-market", reason: "World lists no market on this release's outcome.", fallback: null } };
    }
    const url = worldEventUrl(link.ticker);
    if (!client.configured) {
      const bracket = req.side === "long" ? link.hawkish : link.dovish;
      return {
        refusal: {
          ...base,
          state: "unavailable",
          reason: client.config.reason ?? "World quotes unavailable.",
          fallback: { url, label: `Hedge on World: buy “${bracket}”` },
        },
      };
    }
    const ev = await client.event(link.ticker, meter);
    const options = bracketOptions(ev.markets);
    const market = req.market ? ev.markets.find((m) => m.ticker === req.market) : defaultBracket(ev.markets, req.side);
    if (!market) {
      return {
        refusal: { ...base, state: "no-market", reason: "No bracket on World's market prices against this position right now.", fallback: { url, label: "Open on World" }, options },
      };
    }
    const no = !!req.market && req.outcome === "no";
    return { market, side: no ? "no" : "yes", pays: `the Fed's decision is ${no ? "not " : ""}“${market.label}”`, eventTicker: ev.ticker, url, options };
  }

  if (req.kind === "updown") return updownTarget(req, client, now, meter);

  // Floor: the hourly Up/Down round over the release.
  const asset = updownAsset(req.symbol ?? "");
  if (!asset) return { refusal: { ...base, state: "no-market", reason: "No World market for this window.", fallback: null } };
  const releaseAt = releaseAtOf(req.eventId) ?? releaseAtHint ?? null;
  if (releaseAt === null) return { refusal: { ...base, state: "no-market", reason: "No World market for this window.", fallback: null } };
  if (!client.configured) {
    return {
      refusal: {
        ...base,
        state: "unavailable",
        reason: client.config.reason ?? "World quotes unavailable.",
        fallback: { url: WORLD_CRYPTO_URL, label: `${asset} hourly rounds on World` },
      },
    };
  }
  if (releaseAt < now - 30 * 60_000) return { refusal: { ...base, state: "no-market", reason: "This release has passed.", fallback: null } };
  const rounds = (await client.seriesEvents(updownSeries(asset), meter)).flatMap((e) => e.markets);
  const round = pickRound(rounds, releaseAt);
  if (!round) {
    return {
      refusal: {
        ...base,
        state: "no-market",
        reason: "No World market for this window yet: World lists each hourly round shortly before it opens.",
        fallback: { url: WORLD_CRYPTO_URL, label: `${asset} hourly rounds on World` },
      },
    };
  }
  const down = req.side === "long";
  return {
    market: round,
    // An Up/Down round resolves YES ("Up") when it closes at or above its open.
    side: down ? "no" : "yes",
    pays: `${asset} closes the ${fmtEtTime(round.openTime)}–${fmtEtTime(round.closeTime)} ET hour ${down ? "below" : "above"} where it opened`,
    eventTicker: round.eventTicker,
    url: round.url,
    options: [],
  };
}

/**
 * Up/Down: the round the trader picked on the World card. `side` "long"
 * buys Up (YES: closes at or above the open), "short" buys Down (NO).
 */
async function updownTarget(req: WorldCoverRequest, client: WorldClient, now: number, meter: Meter): Promise<Target> {
  const base = { kind: req.kind, eventId: req.eventId };
  const ticker = req.market!;
  const parsed = parseRoundTicker(ticker);
  if (!parsed) return { refusal: { ...base, state: "no-market", reason: "That is not a World Up/Down round.", fallback: null } };
  const url = worldMarketUrl(ticker);
  if (!client.configured) {
    return { refusal: { ...base, state: "unavailable", reason: client.config.reason ?? "World quotes unavailable.", fallback: { url, label: "Open on World" } } };
  }
  const market = await client.market(ticker, meter);
  if (market.status !== "active" && market.status !== "") {
    return { refusal: { ...base, state: "no-market", reason: "This round is no longer trading on World.", fallback: { url, label: "Open on World" } } };
  }
  if (market.closeTime && market.closeTime - now < ROUND_LAST_CALL_MS) {
    return { refusal: { ...base, state: "no-market", reason: "This round is about to close: take the next one.", fallback: null } };
  }
  const up = req.side === "long";
  const beat = market.openPrice ?? priceFromSubtitle(market.label);
  const level = beat !== null ? ` $${beat.toLocaleString("en-US", { maximumFractionDigits: beat < 10 ? 4 : 2 })}` : " its open";
  return {
    market,
    side: up ? "yes" : "no",
    pays: `${parsed.asset} closes this ${WINDOW_WORDS(parsed.windowMin)} round ${up ? "at or above" : "below"}${level} (Chainlink 60-second average)`,
    eventTicker: market.eventTicker,
    url,
    options: [],
  };
}

/** World stops taking a round's orders near its close; Brace stops quoting a little before. */
export const ROUND_LAST_CALL_MS = 20_000;

const WINDOW_WORDS = (n: number) => (n === 60 ? "1-hour" : `${n}-minute`);

/** "WXSOL15M-26DEC072315-15" → { asset: "SOL", windowMin: 15 }; null for anything else. */
export function parseRoundTicker(ticker: string): { asset: string; windowMin: number } | null {
  const m = /^WX([A-Z]+?)(5|15|60)M-\d{2}[A-Z]{3}\d{6}-(5|15|60)$/.exec(ticker);
  if (!m || m[2] !== m[3] || !roundAsset(m[1])) return null;
  return { asset: m[1], windowMin: Number(m[2]) };
}

function refusal(req: WorldCoverRequest, err: unknown, fallback: WorldCoverRefusal["fallback"] = null, options?: WorldCoverRefusal["options"]): WorldCoverRefusal {
  const base = { kind: req.kind, eventId: req.eventId, fallback, options };
  if (err instanceof WorldError) {
    if (err.code === "restricted") return { ...base, state: "restricted", reason: err.message, fallback: null };
    if (err.code === "unavailable" || err.code === "auth") return { ...base, state: "unavailable", reason: err.code === "auth" ? "World quotes unavailable: World refused Brace's key." : err.message };
    if (err.code === "no-route" || err.code === "price-impact" || err.code === "not-found") return { ...base, state: "refused", reason: err.message };
    return { ...base, state: "error", reason: err.message };
  }
  return { ...base, state: "error", reason: "World could not be priced right now." };
}

const round2 = (x: number) => Math.round(x * 100) / 100;
