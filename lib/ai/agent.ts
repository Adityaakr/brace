/**
 * Brace AI's loop: one question in, a stream of text, steps (one per data
 * read, timed), cards, sources and follow-up questions out. A manual tool loop over the Messages API (streaming), so every
 * tool call is validated, bounded and logged here, and the browser only
 * ever sees answer text.
 *
 * Cost and latency:
 *  - the tools and system prompt are a constant prefix with a cache
 *    breakpoint, and top-level automatic caching moves the breakpoint
 *    forward each round, so round 2+ of a question reads round 1 from cache;
 *  - independent tool calls in one round run concurrently;
 *  - rounds, output tokens and tool-result size are capped.
 *
 * The model client is injected (`CallModel`), so tests script the model and
 * no test needs a key.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { AiConfig } from "./config";
import { followUps } from "./followups";
import { preface, SYSTEM_PROMPT } from "./prompt";
import { Registry, runTool, stepDetail, TOOL_LABEL, TOOL_PAST, TOOLS, type AiData } from "./tools";
import type { Card, ChatContext, ChatRequest, EventCard, MarketCard, SourceRef, StreamEvent } from "./types";

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type Message = Anthropic.Beta.Messages.BetaMessage;
type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;

export type CallModel = (params: Params, opts: { signal: AbortSignal; onText: (delta: string) => void }) => Promise<Message>;

/** The real model: stream text deltas as they arrive, resolve with the complete message. */
export function anthropicCaller(client: Anthropic): CallModel {
  return (params, { signal, onText }) => {
    const stream = client.beta.messages.stream(params, { signal });
    stream.on("text", onText);
    return stream.finalMessage();
  };
}

/** Models that take server-side refusal fallback (`fallbacks: "default"`). */
export const FALLBACK_MODELS = new Set(["claude-sonnet-5-5", "claude-opus-5-5", "claude-opus-5", "claude-fable-5-1", "claude-fable-5-2"]);
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export interface RunStats {
  rounds: number;
  tools: string[];
  stop: "end" | "max_tokens" | "refusal" | "rounds" | "aborted";
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

export interface ChatDeps {
  call: CallModel;
  data: AiData;
  config: Pick<AiConfig, "model" | "effort" | "maxTokens" | "maxToolRounds">;
  now: number;
  signedIn: boolean;
}

function contextLine(c: ChatContext | undefined): string | null {
  if (!c) return null;
  if (c.kind === "event") return `The user is looking at the event page for event id "${c.id}" (/e/${c.id}). Questions like "this event" mean it.`;
  if (c.kind === "market") return `The user is looking at the ${c.symbol} market (/markets/${c.symbol}). Questions like "this market" mean it.`;
  return `The user is on the page ${c.path}.`;
}

/** The request body for one round. Stable fields first; only `messages` grows. */
export function buildParams(cfg: ChatDeps["config"], messages: MessageParam[]): Params {
  return {
    model: cfg.model,
    max_tokens: cfg.maxTokens,
    system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
    tools: TOOLS,
    messages,
    output_config: { effort: cfg.effort },
    // Automatic caching: the breakpoint follows the conversation, so each tool round reads the last one from cache.
    cache_control: { type: "ephemeral" },
    ...(FALLBACK_MODELS.has(cfg.model) ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
  };
}

/** The conversation as the API takes it: earlier turns as plain text, the context preface in the newest user turn. */
export function toMessages(req: ChatRequest, now: number, signedIn: boolean): MessageParam[] {
  const msgs: MessageParam[] = req.messages.map((t) => ({ role: t.role, content: t.content }));
  const last = req.messages.at(-1)!;
  msgs[msgs.length - 1] = {
    role: "user",
    content: [
      { type: "text", text: preface(now, contextLine(req.context), signedIn) },
      { type: "text", text: last.content },
    ],
  };
  return msgs;
}

const LINK = /\]\((\/(?:e|markets|trade)\/[^)\s#?]+)/g;
/** A markdown table's separator row: the answer already lays figures out as a table. */
const TABLE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/m;

/**
 * The answer's cards: first the data its reads returned (liq-odds results, World's rounds, and the
 * markets an event moves unless the answer already has a table), then the events and markets it
 * links to (in order, at most four), else the ones it opened.
 */
export function pickCards(answer: string, reg: Registry, focus: string[]): Card[] {
  const data: Card[] = [...reg.odds.slice(-3), ...[...reg.world.values()].slice(0, 2)];
  const moves = [...reg.moves.values()][0];
  if (moves && !TABLE.test(answer)) data.push(moves);
  return [...data, ...linkCards(answer, reg, focus)];
}

function linkCards(answer: string, reg: Registry, focus: string[]): (EventCard | MarketCard)[] {
  const seen = new Set<string>();
  const cards: (EventCard | MarketCard)[] = [];
  const add = (c: EventCard | MarketCard | undefined) => {
    if (!c) return;
    const k = c.kind === "event" ? `e:${c.id}` : `m:${c.symbol}`;
    if (seen.has(k) || cards.length >= 4) return;
    seen.add(k);
    cards.push(c);
  };
  for (const m of answer.matchAll(LINK)) {
    const [, kind, raw] = /^\/(e|markets|trade)\/(.+)$/.exec(m[1]!) ?? [];
    let id: string;
    try {
      id = decodeURIComponent(raw ?? "");
    } catch {
      continue;
    }
    add(kind === "e" ? reg.events.get(id) : reg.markets.get(id.toUpperCase()));
  }
  if (!cards.length) for (const f of focus.slice(0, 2)) add(f.startsWith("e:") ? reg.events.get(f.slice(2)) : reg.markets.get(f.slice(2)));
  return cards;
}

/** Tool calls run per round; extras get an error result asking for fewer at a time. */
export const MAX_CALLS_PER_ROUND = 6;
/** Tool-result characters per question (~15k tokens); a result that would pass it is not sent. */
export const MAX_RESULT_CHARS = 60_000;
const SPENT = "Not sent: this question has read its share of data. Answer with what you have and say what is missing.";

const toolUses = (content: Message["content"]) => content.filter((b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === "tool_use");

/**
 * The turn as it is sent back. After a mid-output server-side fallback, the blocks before the last
 * `fallback` block are the declined model's: only its text goes back (its thinking and tool calls
 * are dropped and never run), and every `fallback` block stays where it was.
 */
export function echoable(content: Message["content"]): Message["content"] {
  let cut = -1;
  content.forEach((b, i) => {
    if (b.type === "fallback") cut = i;
  });
  if (cut < 0) return content;
  return [...content.slice(0, cut).filter((b) => b.type === "text" || b.type === "fallback"), ...content.slice(cut)];
}

export async function runChat(req: ChatRequest, deps: ChatDeps, emit: (e: StreamEvent) => void, signal: AbortSignal): Promise<RunStats> {
  const { call, data, config, now, signedIn } = deps;
  const reg = new Registry();
  const focus: string[] = [];
  const stats: RunStats = { rounds: 0, tools: [], stop: "end", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
  const messages = toMessages(req, now, signedIn);
  let answer = "";
  let emitted = false;

  const onText = (d: string) => {
    if (!d) return;
    // A note before a tool call and the answer after it read as two paragraphs.
    if (!emitted && answer && !answer.endsWith("\n")) {
      answer += "\n\n";
      emit({ t: "text", d: "\n\n" });
    }
    emitted = true;
    answer += d;
    emit({ t: "text", d });
  };

  let resultChars = 0;
  let steps = 0;
  const finish = (stop: RunStats["stop"]) => {
    stats.stop = stop;
    const cards = stop === "refusal" ? [] : pickCards(answer, reg, focus);
    if (cards.length) emit({ t: "cards", cards });
    if (stop !== "refusal" && stop !== "aborted") {
      if (reg.sources.size) {
        const sources = [...reg.sources].slice(0, 6);
        const refs: SourceRef[] = sources.map((name) => {
          const url = reg.links.get(name);
          return url ? { name, url } : { name };
        });
        emit({ t: "sources", sources, refs });
      }
      const asked = req.messages.filter((m) => m.role === "user").map((m) => m.content);
      const next = followUps({ cards, tools: stats.tools, asked, signedIn, answer });
      if (next.length) emit({ t: "next", questions: next });
    }
    if (stop !== "aborted") emit({ t: "done", stop: stop === "end" ? "end" : stop });
    return stats;
  };

  for (let round = 0; ; round++) {
    if (signal.aborted) return finish("aborted");
    emitted = false;
    let msg!: Message;
    for (let attempt = 0; ; attempt++) {
      try {
        msg = await call(buildParams(config, messages), { signal, onText });
        break;
      } catch (err) {
        // A tool input the SDK could not parse: retry the round once if nothing from it reached the
        // user. API errors (rate limits, auth, overload, dropped connections, which the client has
        // already retried) go up.
        if (signal.aborted) return finish("aborted");
        if (err instanceof Anthropic.APIError || emitted || attempt >= 1) throw err;
      }
    }
    stats.rounds++;
    const u = msg.usage;
    stats.usage.input += u.input_tokens ?? 0;
    stats.usage.output += u.output_tokens ?? 0;
    stats.usage.cacheRead += u.cache_read_input_tokens ?? 0;
    stats.usage.cacheWrite += u.cache_creation_input_tokens ?? 0;

    if (msg.stop_reason === "refusal") {
      if (!answer) onText("I can't help with that one. Ask me about markets, events, liq odds or how Brace works.");
      return finish("refusal");
    }
    const content = echoable(msg.content);
    const uses = toolUses(content);
    if (msg.stop_reason === "max_tokens") return finish("max_tokens");
    if (msg.stop_reason !== "pause_turn" && (msg.stop_reason !== "tool_use" || uses.length === 0)) return finish("end");
    if (round >= config.maxToolRounds) {
      onText("\n\nI stopped there to keep this quick; ask a narrower question for more detail.");
      return finish("rounds");
    }

    // Append the turn (thinking and fallback blocks kept in place), then every result in one user turn.
    messages.push({ role: "assistant", content });
    if (msg.stop_reason === "pause_turn") continue;
    const refuse = (id: string, text: string) => ({ type: "tool_result" as const, tool_use_id: id, content: text, is_error: true });
    const results = await Promise.all(
      uses.map(async (t, i) => {
        if (i >= MAX_CALLS_PER_ROUND) return refuse(t.id, `Not run: at most ${MAX_CALLS_PER_ROUND} calls per step. Ask for fewer at a time.`);
        if (resultChars >= MAX_RESULT_CHARS) return refuse(t.id, SPENT);
        stats.tools.push(t.name);
        // Every read the panel shows is one that ran: its step opens here and closes with its timing.
        const id = `s${++steps}`;
        const detail = stepDetail(t.name, t.input);
        emit({ t: "step", id, tool: t.name, label: TOOL_LABEL[t.name] ?? "Reading Brace data", past: TOOL_PAST[t.name] ?? "Read Brace data", ...(detail ? { detail } : {}) });
        const t0 = performance.now();
        const r = await runTool(t.name, t.input, data, reg, now);
        const ms = Math.round(performance.now() - t0);
        if (resultChars + r.content.length > MAX_RESULT_CHARS) {
          emit({ t: "step_done", id, ms, ok: false, summary: "not sent: this question's data budget is spent" });
          return refuse(t.id, SPENT);
        }
        resultChars += r.content.length;
        emit({ t: "step_done", id, ms, ok: !r.isError, ...(r.detail ? { detail: r.detail } : {}), ...(r.summary ? { summary: r.summary } : {}) });
        if (!r.isError && (t.name === "get_event" || t.name === "get_market")) {
          const inp = t.input as Record<string, unknown>;
          const key = t.name === "get_event" ? `e:${String(inp.event_id ?? "").trim().toLowerCase().replace(/^\/?e\//, "")}` : `m:${String(inp.symbol ?? "").trim().toUpperCase()}`;
          if (!focus.includes(key)) focus.push(key);
        }
        return { type: "tool_result" as const, tool_use_id: t.id, content: r.content, ...(r.isError ? { is_error: true } : {}) };
      }),
    );
    messages.push({ role: "user", content: results });
  }
}
