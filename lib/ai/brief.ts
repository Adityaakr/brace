/**
 * The Brace AI summary card: a short read of one market (a World round or
 * outcome) or one release, written without a question, next to the
 * trader's own Phoenix book.
 *
 * Every number is computed here, before the model sees anything: the odds
 * and how they moved, the trader's exposure, the modeled liq odds through
 * the round or the release (lib/odds), whether the market hedges the book
 * and at what size. The model only turns those facts into three or four
 * plain sentences, and is told to use no number that is not in them. With
 * the model off, rate limited or failing, the same facts render with a
 * templated summary that says so.
 *
 * Pure: no I/O. The route (app/api/ai/brief) gathers the inputs.
 */
import { MODEL_VERSION } from "@/config/models";
import { modelFor, windowOdds, computeLiqOdds } from "@/lib/odds";
import type { EventDef, Position } from "@/lib/types";
import type { WorldMarketView } from "@/lib/world/market";

export type BriefSubject = { kind: "world"; ticker: string } | { kind: "event"; id: string };

const TICKER = /^WX[A-Z0-9]{2,24}-[0-9A-Z]{5,12}(-[A-Z0-9.]{1,12})?$/;
const EVENT_ID = /^[a-z0-9][a-z0-9-]{2,79}$/;

/** "world:WXSOL5M-26DEC081400-5" or "event:fed-2026-12-09"; null for anything else. */
export function parseSubject(raw: string | null | undefined): BriefSubject | null {
  if (!raw) return null;
  const m = /^(world|event):(.+)$/.exec(raw.trim());
  if (!m) return null;
  if (m[1] === "world") return TICKER.test(m[2]) ? { kind: "world", ticker: m[2] } : null;
  return EVENT_ID.test(m[2]) ? { kind: "event", id: m[2] } : null;
}

export const subjectKey = (s: BriefSubject) => (s.kind === "world" ? `world:${s.ticker}` : `event:${s.id}`);

export interface BriefFact {
  label: string;
  value: string;
  /** A model output (liq odds), labelled "Modeled" in the card. */
  modeled?: boolean;
  wide?: boolean;
}

export type HedgeVerdict = "hedges" | "wrong-side" | "no-position" | "signed-out" | "n/a";

export interface BriefHedge {
  verdict: HedgeVerdict;
  /** What to buy, in words: "Down", "Yes on “50+ bps increase”". Null when nothing hedges. */
  buy: string | null;
  /** USD it should pay if it wins (the loss in a 3σ move, capped at the collateral). */
  payoutUsd: number | null;
  /** What that costs at World's ask now. */
  costUsd: number | null;
  note: string;
}

export interface BriefSource {
  label: string;
  url?: string;
}

export interface Brief {
  subject: string;
  /** "ai": written by the model; "fallback": Brace's own template (with `reason`). */
  state: "ai" | "fallback";
  summary: string;
  facts: BriefFact[];
  hedge: BriefHedge;
  risks: string[];
  sources: BriefSource[];
  model: string | null;
  modelVersion: string;
  generatedAt: number;
  /** Seconds this answer may be reused for. */
  ttlSec: number;
  cached?: boolean;
  reason?: string;
}

/** The trader's positions as the brief needs them. */
export interface BriefInputs {
  now: number;
  /** null when signed out (no saved book). */
  positions: Position[] | null;
}

export interface WorldBriefInputs extends BriefInputs {
  view: WorldMarketView;
  /** The Brace event a World event market covers, with its hawkish / dovish brackets (Fed). */
  event?: { def: EventDef; hawkish: string; dovish: string } | null;
}

export interface EventBriefInputs extends BriefInputs {
  def: EventDef;
  /** The crowd's odds on the release's outcomes, top first (World brackets for the Fed). */
  crowd: { label: string; prob: number; source: string }[];
  crowdUrl?: string | null;
  /** World's hedge for this release, when it lists one. */
  world?: { hawkish: string; dovish: string; url: string; asks: Record<string, number | null> } | null;
}

const pct = (p: number) => {
  if (!Number.isFinite(p) || p <= 0) return "<0.01%";
  const v = p * 100;
  if (v < 0.01) return "<0.01%";
  if (v < 1) return `${v.toPrecision(2).replace(/\.?0+$/, "")}%`;
  if (v < 10) return `${v.toFixed(1)}%`;
  return `${Math.round(v)}%`;
};
const usd = (x: number) => (x >= 100 ? `$${Math.round(x).toLocaleString("en-US")}` : `$${x.toFixed(2)}`);
const px = (x: number) => `$${x.toLocaleString("en-US", { minimumFractionDigits: x < 10 ? 4 : 2, maximumFractionDigits: x < 10 ? 4 : 2 })}`;
const c = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}¢`);
const base = (symbol: string) => symbol.toUpperCase().replace(/-PERP$/, "");
const MIN_YEAR = 365 * 24 * 60;

/** The collateral a 3σ move over `minutes` (plus a release jump) would take from a position. */
function lossIn3Sigma(p: Position, minutes: number, event: EventDef | null): number {
  const { annualVol, jumpSd } = modelFor(p, event);
  const sd = Math.sqrt(annualVol * annualVol * (minutes / MIN_YEAR) + jumpSd * jumpSd);
  const stress = 3 * sd;
  const distance = windowOdds(p, 0).distance;
  return stress >= distance ? p.collateral : p.notional * stress;
}

/**
 * When the hedge's own price is near $1 it costs almost what it pays: the
 * market already prices the outcome as near certain, so the cover adds little.
 */
function pricey(ask: number | null, what: string): string {
  return ask !== null && ask >= 0.9 ? ` At ${c(ask)} a share, ${what} costs nearly what it pays: World already prices it as near certain, so it adds little cover.` : "";
}

/** A liquidation price, or plain words when the margin puts it beyond any price the asset could reach (a long under 1x). */
function liqPriceLine(price: number, mark: number): string {
  const reachable = Number.isFinite(price) && price > mark * 0.02 && price < mark * 50;
  return reachable ? px(price) : "Out of reach at this margin";
}

const exposureLine = (ps: Position[]) => {
  const long = ps.filter((p) => p.side === "long").reduce((s, p) => s + p.notional, 0);
  const short = ps.filter((p) => p.side === "short").reduce((s, p) => s + p.notional, 0);
  const lev = Math.max(...ps.map((p) => p.leverage));
  const net = long - short;
  const side = net >= 0 ? "Long" : "Short";
  return `${side} ${usd(Math.abs(net))}${long && short ? ` net (${usd(long)} long, ${usd(short)} short)` : ""} · up to ${lev.toFixed(lev < 10 ? 1 : 0)}×`;
};

/** The odds line, with the move since the first point of the history. */
function oddsFact(view: WorldMarketView): BriefFact | null {
  if (view.prob === null) return null;
  const first = view.history[0]?.p;
  const move = first !== undefined ? view.prob - first : null;
  const since = view.kind === "round" ? "since the open" : "this week";
  const moved = move !== null && Math.abs(move) >= 0.005 ? ` (${move > 0 ? "+" : "−"}${Math.round(Math.abs(move) * 100)} pts ${since})` : move !== null ? ` (flat ${since})` : "";
  return { label: `World odds, ${view.yesLabel}`, value: `${pct(view.prob)}${moved}`, wide: true };
}

export function worldBrief(i: WorldBriefInputs): Omit<Brief, "state" | "summary" | "model" | "generatedAt" | "ttlSec"> {
  const { view, now } = i;
  const facts: BriefFact[] = [];
  const risks: string[] = [];
  const odds = oddsFact(view);
  if (odds) facts.push(odds);
  if (view.kind === "round") {
    if (view.priceToBeat !== null) facts.push({ label: "Price to beat", value: px(view.priceToBeat) });
    facts.push({ label: "Prices", value: `${view.yesLabel} ${c(view.yesAsk)} · ${view.noLabel} ${c(view.noAsk)}` });
  } else {
    facts.push({ label: "Prices", value: `Yes ${c(view.yesAsk)} · No ${c(view.noAsk)}` });
    if (view.openInterestUsd) facts.push({ label: "Open interest", value: usd(view.openInterestUsd) });
  }
  const minsLeft = Math.max(0, (view.closeTime - now) / 60_000);

  let hedge: BriefHedge;
  if (i.positions === null) {
    hedge = { verdict: "signed-out", buy: null, payoutUsd: null, costUsd: null, note: "Connect a wallet or save a Phoenix address to see how this market sits against your positions." };
  } else if (view.kind === "round" && view.asset) {
    const mine = i.positions.filter((p) => base(p.symbol) === view.asset);
    if (!mine.length) {
      hedge = { verdict: "no-position", buy: null, payoutUsd: null, costUsd: null, note: `You hold no ${view.asset} on Phoenix, so this round is a standalone bet, not a hedge.` };
    } else {
      facts.push({ label: `Your ${view.asset} on Phoenix`, value: exposureLine(mine), wide: true });
      const worst = mine.map((p) => ({ p, w: windowOdds(p, minsLeft) })).sort((a, b) => b.w.odds - a.w.odds)[0];
      facts.push({ label: `Liq odds before this round closes`, value: pct(worst.w.odds), modeled: true });
      facts.push({ label: "Liquidation price", value: liqPriceLine(worst.w.liquidationPrice, worst.p.markPrice) });
      const net = mine.reduce((s, p) => s + (p.side === "long" ? p.notional : -p.notional), 0);
      const down = net >= 0;
      const buy = down ? view.noLabel : view.yesLabel;
      const ask = down ? view.noAsk : view.yesAsk;
      const payout = Math.max(1, Math.round(mine.filter((p) => (p.side === "long") === down).reduce((s, p) => s + lossIn3Sigma(p, Math.max(minsLeft, 1), null), 0)));
      hedge = {
        verdict: "hedges",
        buy,
        payoutUsd: payout,
        costUsd: ask !== null ? Math.round(payout * ask * 100) / 100 : null,
        note: `${buy} pays if ${view.asset} closes the round ${down ? "below" : "at or above"} the price to beat, the direction that hurts your ${down ? "long" : "short"}. Sized to the collateral a 3σ move over the round would take.${pricey(ask, buy)}`,
      };
      risks.push("It pays on direction only: a small move the wrong way pays in full, and a move that liquidates you pays the same fixed amount.");
      if (worst.w.odds < 0.001) risks.push(`At these odds the position is unlikely to be liquidated inside the round; the hedge buys protection against the move, not against liquidation.`);
    }
  } else if (view.kind === "event" && i.event) {
    const ps = i.positions;
    if (!ps.length) {
      hedge = { verdict: "no-position", buy: null, payoutUsd: null, costUsd: null, note: "You hold no Phoenix positions, so this outcome is a standalone bet, not a hedge." };
    } else {
      const odds = ps.map((p) => ({ p, q: computeLiqOdds(p, i.event!.def) })).sort((a, b) => b.q.withEvent - a.q.withEvent);
      facts.push({ label: "Your Phoenix book", value: exposureLine(ps), wide: true });
      facts.push({ label: `Liq odds through ${i.event.def.short}`, value: `${pct(odds[0].q.withEvent)} (${base(odds[0].p.symbol)})`, modeled: true });
      const net = ps.reduce((s, p) => s + (p.side === "long" ? p.notional : -p.notional), 0);
      const against = net >= 0 ? i.event.hawkish : i.event.dovish;
      const lines = view.question === against;
      const exposed = ps.filter((p) => (p.side === "long") === net >= 0);
      const payout = Math.max(1, Math.round(exposed.reduce((s, p) => s + lossIn3Sigma(p, 0, i.event!.def), 0)));
      hedge = lines
        ? {
            verdict: "hedges",
            buy: `Yes on “${view.question}”`,
            payoutUsd: payout,
            costUsd: view.yesAsk !== null ? Math.round(payout * view.yesAsk * 100) / 100 : null,
            note: `“${view.question}” is the outcome that hurts a ${net >= 0 ? "net long" : "net short"} book. Sized to the collateral a 3σ release move would take.${pricey(view.yesAsk, `Yes on “${view.question}”`)}`,
          }
        : {
            verdict: "wrong-side",
            buy: null,
            payoutUsd: null,
            costUsd: null,
            note: `This bracket does not pay when your book is hurt: for a ${net >= 0 ? "net long" : "net short"} book the hedge is Yes on “${against}”.`,
          };
      risks.push("It pays on the decision, not on the price: a hawkish statement with the expected decision can still hurt the book while this pays nothing.");
    }
  } else {
    hedge = { verdict: "n/a", buy: null, payoutUsd: null, costUsd: null, note: "Brace has no hedge reading for this market." };
  }
  if (view.kind === "round") risks.push("Settles on Chainlink's 60-second average at the close, not on the last tick or Phoenix's mark.");
  if (view.book.yes?.askQty != null && view.book.yes.askQty < 50) risks.push("World's top of book is thin: a large order fills through its AMM at a worse average price (see the depth table).");
  const sources: BriefSource[] = [
    { label: "World market data", url: view.url },
    ...(view.settlement?.url ? [{ label: `${view.settlement.name} (resolution)`, url: view.settlement.url }] : []),
    ...(i.positions !== null ? [{ label: "Your Phoenix positions (on-chain)" }] : []),
    { label: `Brace liq-odds model ${MODEL_VERSION}`, url: "/docs/MODEL.md" },
  ];
  return { subject: `world:${view.ticker}`, facts, hedge, risks, sources, modelVersion: MODEL_VERSION };
}

export function eventBrief(i: EventBriefInputs): Omit<Brief, "state" | "summary" | "model" | "generatedAt" | "ttlSec"> {
  const { def, now } = i;
  const facts: BriefFact[] = [];
  const risks: string[] = [];
  const hrs = (def.releaseAt - now) / 3_600_000;
  facts.push({ label: "Release", value: `${new Date(def.releaseAt).toISOString().slice(0, 16).replace("T", " ")} UTC${hrs > 0 ? ` (in ${hrs < 48 ? `${Math.round(hrs)} h` : `${Math.round(hrs / 24)} d`})` : ""}`, wide: true });
  if (i.crowd.length) facts.push({ label: `Crowd odds (${i.crowd[0].source})`, value: i.crowd.slice(0, 3).map((c) => `${c.label} ${pct(c.prob)}`).join(" · "), wide: true });
  let hedge: BriefHedge;
  if (i.positions === null) {
    hedge = { verdict: "signed-out", buy: null, payoutUsd: null, costUsd: null, note: "Connect a wallet or save a Phoenix address to see your liq odds through this release." };
  } else if (!i.positions.length) {
    hedge = { verdict: "no-position", buy: null, payoutUsd: null, costUsd: null, note: "You hold no Phoenix positions, so nothing of yours rides on this release." };
  } else {
    const ps = i.positions;
    const odds = ps.map((p) => ({ p, q: computeLiqOdds(p, def) })).sort((a, b) => b.q.withEvent - a.q.withEvent);
    facts.push({ label: "Your Phoenix book", value: exposureLine(ps), wide: true });
    facts.push({ label: `Liq odds through ${def.short}`, value: `${pct(odds[0].q.withEvent)} (${base(odds[0].p.symbol)}, ${odds[0].q.multiple >= 2 ? `${odds[0].q.multiple.toFixed(odds[0].q.multiple < 10 ? 1 : 0)}× a quiet hour` : "near a quiet hour"})`, modeled: true });
    const net = ps.reduce((s, p) => s + (p.side === "long" ? p.notional : -p.notional), 0);
    const exposed = ps.filter((p) => (p.side === "long") === net >= 0);
    const payout = Math.max(1, Math.round(exposed.reduce((s, p) => s + lossIn3Sigma(p, 0, def), 0)));
    if (i.world) {
      const against = net >= 0 ? i.world.hawkish : i.world.dovish;
      const ask = i.world.asks[against] ?? null;
      hedge = {
        verdict: "hedges",
        buy: `Yes on “${against}” on World`,
        payoutUsd: payout,
        costUsd: ask !== null ? Math.round(payout * ask * 100) / 100 : null,
        note: `For a ${net >= 0 ? "net long" : "net short"} book the outcome that hurts is “${against}”. Sized to the collateral a 3σ release move would take.${pricey(ask, `Yes on “${against}”`)}`,
      };
      risks.push("A World hedge pays on the decision, not on the price move.");
    } else {
      hedge = { verdict: "n/a", buy: null, payoutUsd: null, costUsd: null, note: "World lists no market on this release's outcome: cut or shield the position instead (Neutralize)." };
    }
    if (odds[0].q.withEvent > 0.2) risks.push(`${base(odds[0].p.symbol)} has a high modeled chance of liquidation through the release: a hedge pays after the fact, cutting size lowers the odds themselves.`);
  }
  risks.push("Liq odds are Brace's model, not a market price; the crowd's odds are prices on other venues.");
  const sources: BriefSource[] = [
    { label: def.source.name, url: def.source.url },
    ...(i.crowdUrl ? [{ label: `${i.crowd[0]?.source ?? "Crowd"} odds`, url: i.crowdUrl }] : []),
    ...(i.positions !== null ? [{ label: "Your Phoenix positions (on-chain)" }] : []),
    { label: `Brace liq-odds model ${MODEL_VERSION}`, url: "/docs/MODEL.md" },
  ];
  return { subject: `event:${def.id}`, facts, hedge, risks, sources, modelVersion: MODEL_VERSION };
}

export const BRIEF_SYSTEM = `You write the "Brace AI summary" card in Brace Markets, a Solana trading app for leveraged Phoenix perps with World prediction markets as the hedge venue.
You get facts already computed by Brace. Write 3 or 4 plain sentences, under 90 words, for a trader deciding whether to trade or hedge:
1. what the market or release is and where its odds stand and moved;
2. how it relates to the trader's own Phoenix positions (exposure and modeled liq odds), or that they hold none / are signed out;
3. whether it hedges them and at what size and cost, as given;
4. the single most important risk.
Rules: use only numbers that appear in the facts, copied exactly; never invent a price, a probability or a size. Call liq odds "modeled". No advice to buy or sell beyond what the hedge fact says; no hype, no emoji, no markdown, no headings, no lists. If a fact is missing, leave the point out rather than guess.`;

/** The user turn: the facts as plain lines. */
export function briefPrompt(title: string, b: Pick<Brief, "facts" | "hedge" | "risks">): string {
  const lines = [`Market: ${title}`];
  for (const f of b.facts) lines.push(`${f.label}${f.modeled ? " (modeled)" : ""}: ${f.value}`);
  const h = b.hedge;
  lines.push(
    `Hedge reading: ${h.verdict}. ${h.note}${h.buy ? ` Buy: ${h.buy}.` : ""}${h.payoutUsd !== null ? ` Payout if it wins: ${usd(h.payoutUsd)}.` : ""}${h.costUsd !== null ? ` Cost at World's ask now: ${usd(h.costUsd)}.` : ""}`,
  );
  for (const r of b.risks) lines.push(`Risk: ${r}`);
  return lines.join("\n");
}

/** Brace's own summary from the same facts, when the model is not used. */
export function fallbackSummary(title: string, b: Pick<Brief, "facts" | "hedge">): string {
  const odds = b.facts.find((f) => f.label.startsWith("World odds") || f.label.startsWith("Crowd odds"));
  const liq = b.facts.find((f) => f.modeled);
  const parts = [`${title}.`];
  if (odds) parts.push(`${odds.label}: ${odds.value}.`);
  if (liq) parts.push(`Modeled ${liq.label.charAt(0).toLowerCase()}${liq.label.slice(1)}: ${liq.value}.`);
  const h = b.hedge;
  parts.push(h.verdict === "hedges" && h.buy ? `${h.buy} hedges it${h.payoutUsd !== null ? `: win ${usd(h.payoutUsd)}` : ""}${h.costUsd !== null ? ` for about ${usd(h.costUsd)}` : ""}.` : h.note);
  return parts.join(" ");
}

/** The model's text, cleaned: one paragraph, no markdown, capped. Null when it is unusable. */
export function cleanSummary(text: string): string | null {
  const t = text
    .replace(/[*_`#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length < 40) return null;
  return t.length > 700 ? `${t.slice(0, 697).replace(/\s+\S*$/, "")}…` : t;
}
