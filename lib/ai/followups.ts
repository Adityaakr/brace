/**
 * The questions Brace AI offers after an answer: about what that answer
 * actually read (the event it opened, the market or position it priced, the
 * World rounds it checked), never about data it did not touch. Pure, so the
 * agent loop and tests share it; every question is one the tools can answer.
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
}

const norm = (q: string) => q.trim().toLowerCase().replace(/[?.!\s]+$/, "");

export function followUps({ cards, tools, asked, signedIn }: FollowUpInput): string[] {
  const ran = new Set(tools);
  const out: string[] = [];
  const odds = cards.find((c) => c.kind === "odds");
  const event = cards.find((c) => c.kind === "event") ?? cards.find((c) => c.kind === "moves");
  const market = cards.find((c) => c.kind === "market");
  const world = cards.find((c) => c.kind === "world");

  if (odds) {
    out.push(`What about a ${odds.leverage}x ${odds.symbol} ${odds.side === "long" ? "short" : "long"}?`);
    out.push(`What's the highest leverage under 1% liq odds on ${odds.symbol}?`);
  }
  if (event) {
    const title = text(event.kind === "event" ? event.title : event.event.title, 48) ?? "This event";
    if (!odds) out.push(`${title}: what are 10x and 20x liq odds on the markets it moves?`);
    out.push(`${title}: what else lands that day?`);
    if (!ran.has("get_event")) out.push(`${title}: what does the crowd price?`);
    else out.push(`${title}: how did markets move after past releases?`);
  }
  if (market && market.kind === "market" && market.symbol !== odds?.symbol) {
    const sym = market.symbol;
    if (!odds) out.push(`How risky is a 20x ${sym} long through the next event?`);
    if (!ran.has("get_market")) out.push(`${sym}: funding, open interest and 24h move`);
    out.push(`What's the next event that moves ${sym}?`);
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
