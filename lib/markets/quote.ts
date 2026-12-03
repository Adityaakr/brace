/**
 * The Hedge / Floor / Touch quote engine.
 *
 * Every ticket is sized from live depth (each leg walks the venue's asks),
 * carries the venue's taker fee, and states in dollars: what it costs, what
 * it pays, what you keep if the event passes quietly, and the worst case.
 *
 *  - Hedge: buys the event outcome that hurts the position (a hawkish
 *    surprise for a long). Pays on the outcome, not the price path.
 *  - Floor: a ladder of "price below K at expiry" contracts from just under
 *    the mark down to the liquidation price; approximates a put spread
 *    (call spread for shorts). Pays on the price at expiry.
 *  - Touch: one "price touches K before month end" contract at the strike
 *    nearest the liquidation level. Pays on the path, like a liquidation.
 */
import { walkAsks } from "./book";
import { mapLimit } from "./http";
import { Meter } from "./metrics";
import { midProb, type Contract, type Ticket, type TicketKind, type TicketLeg, type QuoteRequest } from "./types";
import { assetOf, type VenueProvider } from "./venue";

export const QUOTE_TTL_MS = 15_000;
/** Floor ladders start this far beyond the mark (the first 1% is the trader's own risk). */
export const FLOOR_START = 0.01;
/** Hedge picks the adverse outcome whose price is nearest this (a 1-in-5 surprise). */
const HEDGE_TARGET_PROB = 0.2;
const MAX_FLOOR_LEGS = 8;

const round2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Stable ticket id from the kind and the markets bought (FNV-1a, no crypto),
 * deliberately not the sizes: a re-quote of the same cover keeps its id while
 * depth moves, and execute re-checks the price separately.
 */
export function ticketId(kind: TicketKind, legs: Pick<TicketLeg, "venue" | "marketTicker" | "side">[]): string {
  let h = 0x811c9dc5;
  const s = `${kind}|${legs.map((l) => `${l.venue}:${l.marketTicker}:${l.side}`).join("|")}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${kind}-${(h >>> 0).toString(36)}`;
}

export interface QuoteOutcome {
  tickets: Ticket[];
  skipped: { kind: TicketKind; reason: string }[];
}

interface Ctx {
  req: QuoteRequest;
  asset: string;
  mark: number;
  liq: number;
  lossAtLiq: number;
  cover: number;
  now: number;
  meter: Meter;
}

export async function quote(
  req: QuoteRequest,
  providers: VenueProvider[],
  opts: { meter?: Meter; now?: number } = {},
): Promise<QuoteOutcome> {
  const meter = opts.meter ?? new Meter();
  const now = opts.now ?? Date.now();
  const { position } = req;
  const mark = position.markPrice;
  const liq = req.liquidationPrice;
  const kinds = req.kinds ?? (["hedge", "floor", "touch", "window"] as TicketKind[]);
  const skipped: QuoteOutcome["skipped"] = [];
  const adverse = position.side === "long" ? liq < mark : liq > mark;
  if (!(mark > 0) || !(liq > 0) || !adverse || !(position.size > 0)) {
    return {
      tickets: [],
      skipped: kinds.map((kind) => ({ kind, reason: "Position has no liquidation level on the losing side of the mark." })),
    };
  }
  const lossAtLiq = round2(position.size * Math.abs(mark - liq));
  const ctx: Ctx = {
    req,
    asset: assetOf(position.symbol),
    mark,
    liq,
    lossAtLiq,
    cover: req.cover ?? lossAtLiq,
    now,
    meter,
  };
  const jobs: Promise<Ticket | null>[] = [];
  const labels: TicketKind[] = [];
  for (const p of providers) {
    for (const kind of kinds) {
      labels.push(kind);
      const fn = QUOTERS[kind];
      jobs.push(
        fn(p, ctx).catch((err: unknown) => {
          skipped.push({ kind, reason: `${p.id}: ${err instanceof Error ? err.message : String(err)}` });
          return null;
        }),
      );
    }
  }
  const results = await Promise.all(jobs);
  const tickets = results.filter((t): t is Ticket => t !== null);
  // Report a kind as skipped only when no venue produced a ticket for it.
  const quoted = new Set(tickets.map((t) => t.kind));
  const reasons = new Map<TicketKind, string>();
  for (const s of skipped) if (!quoted.has(s.kind) && !reasons.has(s.kind)) reasons.set(s.kind, s.reason);
  for (const k of labels) if (!quoted.has(k) && !reasons.has(k)) reasons.set(k, noTicketReason(k));
  tickets.sort((a, b) => order(a.kind) - order(b.kind) || a.cost - b.cost);
  return { tickets, skipped: [...reasons].map(([kind, reason]) => ({ kind, reason })) };
}

const order = (k: TicketKind) => ({ hedge: 0, floor: 1, touch: 2, window: 3 })[k];

function noTicketReason(kind: TicketKind): string {
  if (kind === "hedge") return "No venue lists a contract on this event's outcome.";
  if (kind === "floor") return "No price ladder with strikes between your mark and your liquidation price is trading.";
  if (kind === "window") return "No venue lists an up/down window around this release.";
  return "No touch contract near your liquidation price is listed this month.";
}

// ---------------------------------------------------------------------------

async function hedge(p: VenueProvider, ctx: Ctx): Promise<Ticket | null> {
  const { req, meter } = ctx;
  const ec = await p.eventContracts(req.event, meter);
  if (!ec) return null;
  const pick = pickAdverse(ec.shape, ec.contracts, req.position.side);
  if (!pick) return null;
  const book = await p.orderbook(pick.contract.ticker, meter);
  const asks = pick.side === "yes" ? book.yesAsks : book.noAsks;
  const leg = buildLeg(p, pick.contract, pick.side, pick.label, asks, ctx.cover, req.budget);
  if (!leg) return null;
  const caveats = [
    "Pays on the outcome, not the price: a move caused by the statement, the press conference or anything else is not covered.",
    "Assumes a hawkish surprise (hotter data, bigger hike) is what hurts crypto longs, and a dovish one hurts shorts.",
  ];
  return finish(ctx, "hedge", p.id, [leg], {
    title: `Hedge: ${pick.label}`,
    summary: `Buy ${leg.contracts.toLocaleString("en-US")} "${pick.label}" contracts; each pays $1 if it happens.`,
    caveats,
    impliedPayoutOdds: leg.avgPrice,
  });
}

interface AdversePick {
  contract: Contract;
  side: "yes" | "no";
  label: string;
}

/**
 * The outcome that hurts the position. Categorical (Fed): the most likely
 * outcome more hawkish than the favourite (long) or more dovish (short).
 * Ladder (jobs, CPI): the strike above (long) / below (short) the median whose
 * price is nearest a 1-in-5 surprise.
 */
export function pickAdverse(shape: "categorical" | "ladder", contracts: Contract[], side: "long" | "short"): AdversePick | null {
  const live = contracts.filter((c) => c.status === "active" || c.status === "");
  if (!live.length) return null;
  if (shape === "categorical") {
    // contracts arrive ordered dovish → hawkish
    let fav = 0;
    for (let i = 1; i < live.length; i++) if (midProb(live[i]) > midProb(live[fav])) fav = i;
    const tail = side === "long" ? live.slice(fav + 1) : live.slice(0, fav);
    const priced = tail.filter((c) => c.yesAsk > 0 && c.yesAsk < 1);
    if (!priced.length) return null;
    const best = priced.reduce((a, b) => (midProb(b) > midProb(a) ? b : a));
    return { contract: best, side: "yes", label: best.yesLabel };
  }
  const withP = live.map((c) => ({ c, p: midProb(c) })).sort((a, b) => (a.c.strike.floor ?? 0) - (b.c.strike.floor ?? 0));
  if (side === "long") {
    // YES on "above K" with P(above) below one half, nearest the target.
    const tail = withP.filter((x) => x.p < 0.5 && x.c.yesAsk > 0 && x.c.yesAsk < 1);
    if (!tail.length) return null;
    const best = tail.reduce((a, b) => (Math.abs(b.p - HEDGE_TARGET_PROB) < Math.abs(a.p - HEDGE_TARGET_PROB) ? b : a));
    return { contract: best.c, side: "yes", label: best.c.yesLabel };
  }
  // NO on "above K" (= value below K) with P(below) under one half.
  const tail = withP.filter((x) => 1 - x.p < 0.5 && x.c.noAsk > 0 && x.c.noAsk < 1);
  if (!tail.length) return null;
  const best = tail.reduce((a, b) =>
    Math.abs(1 - b.p - HEDGE_TARGET_PROB) < Math.abs(1 - a.p - HEDGE_TARGET_PROB) ? b : a,
  );
  return { contract: best.c, side: "no", label: best.c.noLabel || `Not ${best.c.yesLabel}` };
}

// ---------------------------------------------------------------------------

async function floor(p: VenueProvider, ctx: Ctx): Promise<Ticket | null> {
  const { req, mark, liq, meter } = ctx;
  const long = req.position.side === "long";
  const ladder = await p.priceLadder(ctx.asset, req.event.releaseAt + 15 * 60_000, meter);
  if (!ladder) return null;
  const top = long ? mark * (1 - FLOOR_START) : mark * (1 + FLOOR_START);
  // Strikes strictly between the liquidation price and the floor's start, nearest the mark first.
  const inBand = ladder.points
    .filter((pt) => pt.contract.status === "active")
    .filter((pt) => (long ? pt.strike > liq && pt.strike <= top : pt.strike < liq && pt.strike >= top))
    .sort((a, b) => (long ? b.strike - a.strike : a.strike - b.strike));
  if (!inBand.length) return null;
  const strikes = thin(inBand, MAX_FLOOR_LEGS);
  // Leg i pays size × (K_i − K_{i+1}) when price finishes past K_i; the last step ends at liq.
  const plan = strikes.map((pt, i) => {
    const nextK = i + 1 < strikes.length ? strikes[i + 1].strike : liq;
    const step = Math.abs(pt.strike - nextK);
    return { pt, contracts: Math.max(1, Math.round(req.position.size * step)) };
  });
  const budgetPerLeg = req.budget !== undefined ? req.budget / plan.length : undefined;
  const legs = await mapLimit(plan, 4, async ({ pt, contracts }) => {
    const book = await p.orderbook(pt.contract.ticker, meter);
    const side = long ? "no" : "yes";
    const label = long ? `Below ${fmtPrice(pt.strike)} at expiry` : `Above ${fmtPrice(pt.strike)} at expiry`;
    return buildLeg(p, pt.contract, side, label, side === "yes" ? book.yesAsks : book.noAsks, contracts, budgetPerLeg);
  });
  const filled = legs.filter((l): l is TicketLeg => l !== null);
  if (!filled.length) return null;
  const expiry = ladder.expiry;
  const caveats = [
    `Pays on the price at expiry (${fmtTime(expiry)}), not the path: a wick that liquidates you and recovers before expiry pays nothing.`,
  ];
  const windowEnd = req.windowEnd ?? req.event.releaseAt + 60 * 60_000;
  if (expiry > windowEnd + 3 * 3_600_000) caveats.push("The nearest trading ladder expires hours after the event; it covers the day, not just the print.");
  const hi = strikes[0].strike;
  return finish(ctx, "floor", p.id, filled, {
    title: `Floor: ${fmtPrice(hi)} → ${fmtPrice(liq)}`,
    summary: `${filled.length} price contract${filled.length > 1 ? "s" : ""} that pay as ${ctx.asset} finishes ${long ? "below" : "above"} ${fmtPrice(hi)}, up to your liquidation price, at ${fmtTime(expiry)}.`,
    caveats,
    impliedPayoutOdds: filled[filled.length - 1].avgPrice,
  });
}

/** Keep at most n strikes, evenly spread, always keeping both ends. */
function thin<T>(xs: T[], n: number): T[] {
  if (xs.length <= n) return xs;
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(xs[Math.round((i * (xs.length - 1)) / (n - 1))]);
  return out;
}

// ---------------------------------------------------------------------------

async function touch(p: VenueProvider, ctx: Ctx): Promise<Ticket | null> {
  const { req, mark, liq, meter } = ctx;
  const long = req.position.side === "long";
  const all = await p.touchContracts(ctx.asset, req.event.releaseAt, meter);
  // Long: "price falls below K" with K between liq and mark (touching K comes no later than liquidation).
  const candidates = all.filter((c) => {
    // A strike already touched this month trades near $1: it is no longer cover.
    if (c.yesBid >= 0.95) return false;
    if (long) return c.strike.type === "less" && c.strike.cap !== null && c.strike.cap >= liq && c.strike.cap < mark;
    return c.strike.type === "greater" && c.strike.floor !== null && c.strike.floor <= liq && c.strike.floor > mark;
  });
  if (!candidates.length) return null;
  const k = (c: Contract) => (long ? (c.strike.cap ?? 0) : (c.strike.floor ?? 0));
  // Nearest the liquidation price: the cheapest strike that still pays before you are liquidated.
  const best = candidates.reduce((a, b) => (Math.abs(k(b) - liq) < Math.abs(k(a) - liq) ? b : a));
  const book = await p.orderbook(best.ticker, meter);
  const label = long ? `${ctx.asset} trades below ${fmtPrice(k(best))} this month` : `${ctx.asset} trades above ${fmtPrice(k(best))} this month`;
  const leg = buildLeg(p, best, "yes", label, book.yesAsks, ctx.cover, req.budget);
  if (!leg) return null;
  return finish(ctx, "touch", p.id, [leg], {
    title: `Touch cover at ${fmtPrice(k(best))}`,
    summary: `Pays $1 per contract the moment ${ctx.asset} touches ${fmtPrice(k(best))}, any time until ${fmtTime(best.closeTime)}.`,
    caveats: [
      "Covers the path like a liquidation does, but the price includes the whole month's risk, not only this event.",
      "It also pays if the touch happens after you have closed the position.",
    ],
    impliedPayoutOdds: leg.avgPrice,
  });
}

// ---------------------------------------------------------------------------

async function upDown(p: VenueProvider, ctx: Ctx): Promise<Ticket | null> {
  if (!p.windowContract) return null;
  const { req, meter } = ctx;
  const long = req.position.side === "long";
  const c = await p.windowContract(ctx.asset, req.event.releaseAt, meter);
  if (!c) return null;
  const book = await p.orderbook(c.ticker, meter);
  const side = long ? "no" : "yes";
  const label = long ? `${ctx.asset} closes the window down` : `${ctx.asset} closes the window up`;
  const leg = buildLeg(p, c, side, label, side === "yes" ? book.yesAsks : book.noAsks, ctx.cover, req.budget);
  if (!leg) return null;
  const minutes = Math.round((c.closeTime - c.openTime) / 60_000);
  return finish(ctx, "window", p.id, [leg], {
    title: `Window: ${ctx.asset} ${long ? "down" : "up"} over the release`,
    summary: `Pays $1 per contract if ${ctx.asset} ends the ${minutes}-minute window from ${fmtTime(c.openTime)} ${long ? "below" : "above"} where it started.`,
    caveats: [
      "Pays on direction over the window, not on reaching your liquidation price: a small move pays, a wick that recovers does not.",
      "Priced near a coin flip, so full cover costs about half the payout.",
    ],
    impliedPayoutOdds: leg.avgPrice,
  });
}

const QUOTERS: Record<TicketKind, (p: VenueProvider, ctx: Ctx) => Promise<Ticket | null>> = {
  hedge,
  floor,
  touch,
  window: upDown,
};

// ---------------------------------------------------------------------------

function buildLeg(
  p: VenueProvider,
  contract: Contract,
  side: "yes" | "no",
  label: string,
  asks: { price: number; size: number }[],
  wanted: number,
  budget: number | undefined,
): TicketLeg | null {
  const want = Math.max(1, Math.ceil(wanted));
  const fill = walkAsks(asks, { contracts: want, budget, maxPrice: 0.99 });
  if (fill.contracts <= 0) return null;
  const fee = p.takerFee(fill.fills, contract);
  return {
    venue: p.id,
    marketTicker: contract.ticker,
    side,
    label,
    contracts: fill.contracts,
    wanted: want,
    avgPrice: Math.round(fill.avgPrice * 10_000) / 10_000,
    worstPrice: fill.worstPrice,
    premium: fill.premium,
    fee,
    cost: round2(fill.premium + fee),
    levels: fill.levels,
    url: contract.url,
  };
}

function finish(
  ctx: Ctx,
  kind: TicketKind,
  venue: Ticket["venue"],
  legs: TicketLeg[],
  text: { title: string; summary: string; caveats: string[]; impliedPayoutOdds: number },
): Ticket {
  const cost = round2(legs.reduce((a, l) => a + l.cost, 0));
  const maxPayout = round2(legs.reduce((a, l) => a + l.contracts, 0));
  const wanted = legs.reduce((a, l) => a + l.wanted, 0);
  const got = legs.reduce((a, l) => a + l.contracts, 0);
  const fill: Ticket["fill"] = got <= 0 ? "none" : got < wanted ? "partial" : "full";
  const caveats = [...text.caveats];
  if (fill === "partial") {
    caveats.push(`The book only had ${got.toLocaleString("en-US")} of ${wanted.toLocaleString("en-US")} contracts at sane prices; this covers $${maxPayout.toFixed(0)} of $${ctx.cover.toFixed(0)}.`);
  }
  return {
    id: ticketId(kind, legs),
    kind,
    venue,
    positionId: ctx.req.position.id,
    eventId: ctx.req.event.id,
    title: text.title,
    summary: text.summary,
    legs,
    cost,
    maxPayout,
    lossAtLiq: ctx.lossAtLiq,
    keepIfRight: round2(-cost),
    worstCase: round2(-(ctx.lossAtLiq + cost)),
    coveredLoss: round2(-(Math.max(0, ctx.lossAtLiq - maxPayout) + cost)),
    impliedPayoutOdds: Math.round(text.impliedPayoutOdds * 10_000) / 10_000,
    fill,
    caveats,
    quotedAt: ctx.now,
    expiresAt: ctx.now + QUOTE_TTL_MS,
  };
}

function fmtPrice(x: number): string {
  if (x >= 1000) return `$${Math.round(x).toLocaleString("en-US")}`;
  if (x >= 10) return `$${x.toFixed(2)}`;
  return `$${x.toFixed(4)}`;
}

function fmtTime(ms: number): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(ms);
}
