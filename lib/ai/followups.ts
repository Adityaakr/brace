/**
 * The questions Brace AI offers after an answer: about what that answer
 * actually read (the event it opened, the market or position it priced, the
 * World rounds it checked), never about data it did not touch, and never
 * about what the answer or its cards already cover. Pure, so the agent loop
 * and tests share it; every question is one the tools can answer.
 */
import type { Card } from "./types";
import { text } from "./shape";

export const MAX_FOLLOW_UPS = 3;

export interface FollowUpInput {
  /** Cards the answer carries, in order: the first event and market are its subject. */
  cards: Card[];
  /** Tools that ran for this answer. */
  tools: string[];
  /** Questions already asked in this chat (never offered again). */
  asked: string[];
  signedIn: boolean;
  /** The answer's text: a topic it already covers is not offered again. */
  answer?: string;
}

/** What an answer's text already covers, by follow-up topic. */
const COVERS = {
  /** Liq odds at both 10x and 20x. */
  ladder: (t: string) => /\b10x\b/i.test(t) && /\b20x\b/i.test(t),
  /** How markets moved after earlier releases. */
  history: (t: string) => /\b(past|previous|prior|earlier|last \d+)\b[^.\n]{0,40}\b(releases?|decisions?|prints?|meetings?|reports?)\b|\bhours? after\b|\bmedian move\b/i.test(t),
  /** Other releases the same day. */
  sameDay: (t: string) => /\balso (lands?|lands|is out|reports?)\b|\bsame (day|morning|afternoon|evening|night)\b/i.test(t),
  /** The crowd's odds. */
  crowd: (t: string) => /\bcrowd\b|\bodds data\b/i.test(t),
};

const norm = (q: string) => q.trim().toLowerCase().replace(/[?.!\s]+$/, "");

export function followUps({ cards, tools, asked, signedIn, answer = "" }: FollowUpInput): string[] {
  const ran = new Set(tools);
  const out: string[] = [];
  const odds = cards.find((c) => c.kind === "odds");
  const event = cards.find((c) => c.kind === "event") ?? cards.find((c) => c.kind === "moves");
  const market = cards.find((c) => c.kind === "market");
  const world = cards.find((c) => c.kind === "world");
  const moves = cards.some((c) => c.kind === "moves");
  // The market the event moves most.
  const lead = !event ? undefined : event.kind === "event" ? event.lead?.symbol : event.rows[0]?.symbol;

  if (odds) {
    out.push(`What about a ${odds.leverage}x ${odds.symbol} ${odds.side === "long" ? "short" : "long"}?`);
    out.push(`What's the highest leverage under 1% liq odds on ${odds.symbol}?`);
  }
  if (event) {
    const title = text(event.kind === "event" ? event.title : event.event.title, 48) ?? "This event";
    // Liq odds by leverage, unless the answer, an odds card or the moves table already gives them.
    const priced = Boolean(odds) || moves || COVERS.ladder(answer);
    if (!priced) out.push(`${title}: what are 10x and 20x liq odds on the markets it moves?`);
    if (!COVERS.sameDay(answer)) out.push(`${title}: what else lands that day?`);
    if (!ran.has("get_event") && !COVERS.crowd(answer)) out.push(`${title}: what does the crowd price?`);
    else if (!COVERS.history(answer)) out.push(`${title}: how did markets move after past releases?`);
    if (lead && !priced) out.push(`How risky is a 20x ${lead} long through the ${title}?`);
  }
  if (market && market.kind === "market" && market.symbol !== odds?.symbol) {
    const sym = market.symbol;
    // 20x, or the market's max when lower; not when the answer already priced that leverage.
    const lev = Math.min(20, market.maxLeverage ?? 20);
    if (!odds && sym !== lead && !new RegExp(`\\b${lev}x\\b`, "i").test(answer)) out.push(`How risky is a ${lev}x ${sym} long through the next event?`);
    if (!ran.has("get_market")) out.push(`${sym}: funding, open interest and 24h move`);
    // Not when its next event is the one this answer is about.
    const here = event?.kind === "event" ? event.id : event?.kind === "moves" ? event.event.id : undefined;
    if (!market.nextEvent || market.nextEvent.id !== here) out.push(`What's the next event that moves ${sym}?`);
  }
  if (world && world.kind === "world") out.push(`How risky is a 20x ${world.asset} long through the next event?`);
  if (ran.has("my_positions") && signedIn) out.push("Which of my positions is closest to liquidation?");
  out.push("Which markets are most at risk into the next print?", "What are the riskiest events for leveraged positions this week?");

  const seen = new Set(asked.map(norm));
  const picked: string[] = [];
  for (const q of out) {
    const k = norm(q);
    if (seen.has(k)) continue;
    seen.add(k);
    picked.push(q);
    if (picked.length >= MAX_FOLLOW_UPS) break;
  }
  return picked;
}
