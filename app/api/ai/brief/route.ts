import { instrument } from "@/lib/stats/counters";
import Anthropic from "@anthropic-ai/sdk";
import type { NextRequest } from "next/server";
import { connection } from "next/server";
import { anthropicCaller, FALLBACK_BETA, FALLBACK_MODELS } from "@/lib/ai/agent";
import { BRIEF_SYSTEM, briefPrompt, cleanSummary, eventBrief, fallbackSummary, parseSubject, subjectKey, worldBrief, type Brief, type BriefSubject } from "@/lib/ai/brief";
import { aiConfig } from "@/lib/ai/config";
import { aiLimiter, clientIp, hashKey } from "@/lib/ai/limit";
import { defForRow } from "@/lib/calendar/engine";
import { getAccount } from "@/lib/phoenix";
import type { Position } from "@/lib/types";
import { world, WorldError } from "@/lib/world/client";
import { worldEventFor } from "@/lib/world/events";
import { worldMarketView } from "@/lib/world/view";
import { savedBookAddress } from "../../../_lib/book";
import { crowdFor } from "../../../_lib/crowd";
import { getEventDef } from "../../../_lib/data";
import { resolveRow } from "../../../_lib/eventpage";

/**
 * GET /api/ai/brief?subject=world:<ticker> | event:<event id>
 *
 * The Brace AI summary card: facts computed by Brace (odds and their move,
 * the caller's Phoenix exposure and modeled liq odds, the hedge and its
 * size) and three or four sentences written by the model from them alone
 * (lib/ai/brief). Personal (it reads the saved book cookie), so never
 * cached at the edge; cached here per subject and book for a short time
 * (30 s for a round, 2 min for an event market, 5 min for a release), so a
 * page of viewers costs one model call per window, not one each.
 *
 * Never fails the card: with Brace AI off, unconfigured, rate limited or
 * erroring, the answer is the same facts with Brace's own summary,
 * `state: "fallback"` and the reason.
 */
export const maxDuration = 30;

const MODEL_TIMEOUT_MS = 18_000;
const memo = new Map<string, { at: number; ttl: number; p: Promise<Brief> }>();
let client: Anthropic | null = null;
let limiter: ReturnType<typeof aiLimiter> | null = null;

const NO_STORE = { "cache-control": "private, no-store" };

async function positionsOf(book: string | null): Promise<Position[] | null> {
  if (!book) return null;
  try {
    return (await getAccount(book)).positions;
  } catch {
    // A book Brace cannot read right now reads as signed out, not as "no positions".
    return null;
  }
}

type Draft = Omit<Brief, "state" | "summary" | "model" | "generatedAt" | "ttlSec">;

async function draftFor(s: BriefSubject, now: number, positions: Position[] | null): Promise<{ draft: Draft; title: string; ttl: number }> {
  if (s.kind === "world") {
    const view = await worldMarketView(s.ticker, world(), { now, spot: false });
    let event: Parameters<typeof worldBrief>[0]["event"] = null;
    if (view.braceEventId) {
      const def = await getEventDef(view.braceEventId);
      const link = worldEventFor(view.braceEventId);
      if (def && link) event = { def, hawkish: link.hawkish, dovish: link.dovish };
    }
    const title = view.kind === "round" ? `${view.title}, World round` : `${view.title}: “${view.question}”`;
    return { draft: worldBrief({ view, now, positions, event }), title, ttl: view.kind === "round" ? 30 : 120 };
  }
  const row = (await resolveRow(s.id, now).catch(() => null))?.row ?? null;
  const def = (await getEventDef(s.id)) ?? (row?.eventId ? await getEventDef(row.eventId) : null) ?? (row ? defForRow(row) : null);
  if (!def) throw new WorldError("not-found", "No release with that id.", 404);
  const link = worldEventFor(s.id) ?? worldEventFor(def.id);
  let crowd: { label: string; prob: number; source: string }[] = [];
  let crowdUrl: string | null = null;
  let worldHedge: Parameters<typeof eventBrief>[0]["world"] = null;
  if (link && world().configured) {
    const ev = await world().event(link.ticker).catch(() => null);
    if (ev) {
      crowd = ev.markets.filter((m) => m.prob !== null).map((m) => ({ label: m.label, prob: m.prob!, source: "World" })).sort((a, b) => b.prob - a.prob);
      crowdUrl = ev.url ?? null;
      worldHedge = { hawkish: link.hawkish, dovish: link.dovish, url: ev.url ?? "", asks: Object.fromEntries(ev.markets.map((m) => [m.label, m.yesAsk])) };
    }
  }
  if (!crowd.length && row?.crowdKey) {
    const c = await crowdFor(row.crowdKey).catch(() => null);
    if (c) {
      crowd = c.outcomes.map((o) => ({ label: o.label, prob: o.prob, source: c.source === "jupiter" ? "Jupiter" : c.source === "polymarket" ? "Polymarket" : c.source === "hyperliquid" ? "Hyperliquid" : String(c.source) })).sort((a, b) => b.prob - a.prob);
      crowdUrl = c.url;
    }
  }
  return { draft: eventBrief({ def, now, positions, crowd, crowdUrl, world: worldHedge }), title: def.title, ttl: 300 };
}

async function write(title: string, draft: Draft, ip: string): Promise<{ summary: string; model: string } | { reason: string }> {
  const cfg = aiConfig();
  if (!cfg.enabled) return { reason: "Brace AI is off on this deployment, so this is Brace's own summary of the same numbers." };
  if (!cfg.ready) return { reason: "Brace AI is not configured here, so this is Brace's own summary of the same numbers." };
  limiter ??= aiLimiter({ perMinute: Math.max(20, cfg.perMinute * 3), perDay: Math.max(400, cfg.perDay * 5), dailyCap: cfg.dailyCap });
  if (!limiter(`brief:${ip}`).ok) return { reason: "Brace AI is busy for you right now, so this is Brace's own summary of the same numbers." };
  client ??= new Anthropic({ maxRetries: 1, timeout: MODEL_TIMEOUT_MS });
  try {
    const msg = await anthropicCaller(client)(
      {
        model: cfg.model,
        max_tokens: 400,
        system: [{ type: "text", text: BRIEF_SYSTEM, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: briefPrompt(title, draft) }],
        output_config: { effort: "low" },
        ...(FALLBACK_MODELS.has(cfg.model) ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
      },
      { signal: AbortSignal.timeout(MODEL_TIMEOUT_MS), onText: () => {} },
    );
    const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join(" ");
    const summary = msg.stop_reason === "refusal" ? null : cleanSummary(text);
    return summary ? { summary, model: msg.model } : { reason: "Brace AI's answer did not come through, so this is Brace's own summary of the same numbers." };
  } catch {
    return { reason: "Brace AI did not answer in time, so this is Brace's own summary of the same numbers." };
  }
}

async function handleGET(req: NextRequest) {
  await connection();
  const subject = parseSubject(req.nextUrl.searchParams.get("subject"));
  if (!subject) return Response.json({ error: "subject must be world:<World market ticker> or event:<event id>" }, { status: 400, headers: NO_STORE });
  const now = Date.now();
  const book = await savedBookAddress().catch(() => null);
  const key = `${subjectKey(subject)}|${book ? hashKey(book) : "anon"}`;
  const hit = memo.get(key);
  if (hit && now - hit.at < hit.ttl * 1000) {
    const b = await hit.p.catch(() => null);
    if (b) return Response.json({ ...b, cached: true, askable: aiConfig().ready }, { headers: NO_STORE });
  }
  if (memo.size > 1000) memo.clear();
  const ip = clientIp(req.headers);
  const t0 = performance.now();
  const p = (async (): Promise<Brief> => {
    const positions = await positionsOf(book);
    const { draft, title, ttl } = await draftFor(subject, now, positions);
    const out = await write(title, draft, ip);
    return "summary" in out
      ? { ...draft, state: "ai", summary: out.summary, model: out.model, generatedAt: now, ttlSec: ttl }
      : { ...draft, state: "fallback", summary: fallbackSummary(title, draft), model: null, generatedAt: now, ttlSec: ttl, reason: out.reason };
  })();
  memo.set(key, { at: now, ttl: 30, p });
  try {
    const b = await p;
    memo.set(key, { at: now, ttl: b.ttlSec, p });
    console.log(JSON.stringify({ at: "ai-brief", subject: subject.kind, state: b.state, ms: Math.round(performance.now() - t0), signedIn: !!book }));
    return Response.json({ ...b, cached: false, askable: aiConfig().ready }, { headers: NO_STORE });
  } catch (err) {
    memo.delete(key);
    const status = err instanceof WorldError ? (err.status === 404 ? 404 : 503) : 503;
    const message =
      err instanceof WorldError && (err.code === "unavailable" || err.code === "auth")
        ? "World is off on this deployment, so there is no market to summarize."
        : err instanceof WorldError && err.status === 404
          ? err.message
          : "Brace could not read this market just now.";
    return Response.json({ error: message }, { status, headers: NO_STORE });
  }
}

export const GET = instrument("ai/brief", handleGET);
