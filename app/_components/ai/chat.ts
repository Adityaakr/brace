/**
 * Brace AI's chat state, kept free of React so it is tested in node: the
 * message shape, how each streamed event changes an answer, the history the
 * next question sends, and the chats this browser session keeps (the current
 * one plus a few earlier ones, in sessionStorage, never sent anywhere).
 */
import type { Card, ChatTurn, SourceRef, StreamEvent } from "@/lib/ai/types";
import { LIMITS } from "@/lib/ai/validate";

/** One data read, as the server reported it: what it read, how long it took, what came back. */
export interface Step {
  id: string;
  tool: string;
  /** "Reading the market" while it runs, "Read the market" once done. */
  label: string;
  past: string;
  detail?: string;
  status: "run" | "done" | "error";
  ms?: number;
  summary?: string;
}

export interface Msg {
  id: string;
  role: "user" | "assistant";
  text: string;
  steps?: Step[];
  cards?: Card[];
  sources?: SourceRef[];
  /** Follow-up questions the server offered with this answer. */
  next?: string[];
  status?: "streaming" | "done" | "error" | "stopped";
  error?: string;
  stop?: string;
  /** When the message was sent (epoch ms), and how long the answer took. */
  at?: number;
  ms?: number;
}

export interface Chat {
  id: string;
  /** The chat's first question. */
  title: string;
  /** When it was last active (epoch ms). */
  at: number;
  msgs: Msg[];
}

export interface Saved {
  msgs: Msg[];
  /** Earlier chats, newest first. */
  chats: Chat[];
}

export const REFUSED = "I can't help with that one. Ask me about markets, events, liq odds or how Brace works.";
export const MAX_MSGS = 40;
export const MAX_CHATS = 8;
const KEY = "brace-ai:v2";
const OLD_KEY = "brace-ai:v1";
const CARD_KINDS = new Set(["event", "market", "odds", "world", "moves"]);

export const uid = () => Math.random().toString(36).slice(2, 10);

/** One streamed event applied to the answer it belongs to. Text is batched by the caller. */
export function applyEvent(m: Msg, e: StreamEvent): Msg {
  switch (e.t) {
    case "step":
      if (m.steps?.some((s) => s.id === e.id)) return m;
      return { ...m, steps: [...(m.steps ?? []), { id: e.id, tool: e.tool, label: e.label, past: e.past, ...(e.detail ? { detail: e.detail } : {}), status: "run" }] };
    case "step_done":
      return {
        ...m,
        steps: (m.steps ?? []).map((s) =>
          s.id === e.id ? { ...s, status: e.ok ? "done" : "error", ms: e.ms, ...(e.detail ? { detail: e.detail } : {}), ...(e.summary ? { summary: e.summary } : {}) } : s,
        ),
      };
    case "text":
      return { ...m, text: m.text + e.d };
    case "cards":
      return { ...m, cards: e.cards.filter((c) => CARD_KINDS.has(c.kind)) };
    case "sources":
      return { ...m, sources: e.refs?.length ? e.refs : e.sources.map((name) => ({ name })) };
    case "next":
      return { ...m, next: e.questions.slice(0, 4) };
    case "done":
      // A declined answer is replaced by one plain sentence, not kept half-written.
      return e.stop === "refusal"
        ? { ...m, text: REFUSED, cards: undefined, sources: undefined, next: undefined, status: "done", stop: e.stop }
        : { ...m, status: "done", stop: e.stop };
    case "error":
      return { ...m, status: "error", error: e.message };
    default:
      return m;
  }
}

/** An answer that ended early: reads still running are marked as not finished. */
export function endAnswer(m: Msg, status: "stopped" | "error", error?: string): Msg {
  const steps = m.steps?.map((s) => (s.status === "run" ? { ...s, status: "error" as const, summary: status === "stopped" ? "stopped" : "did not finish" } : s));
  return { ...m, status, ...(error ? { error } : {}), ...(steps ? { steps } : {}) };
}

/**
 * What the next question sends: questions and finished answers (a declined one as its plain sentence),
 * newest first within the server's budget, so a long chat never grows past what the route accepts.
 */
export function historyFor(list: Msg[]): ChatTurn[] {
  const turns = list
    .filter((m) => m.role === "user" || ((m.status === "done" || m.status === "stopped") && m.text))
    .map((m) => ({ role: m.role, content: m.text.length > LIMITS.turnChars ? m.text.slice(0, LIMITS.turnChars) : m.text }));
  const enc = new TextEncoder();
  const kept: ChatTurn[] = [];
  let chars = 0;
  // Bytes as sent (JSON-escaped, UTF-8), with room left for the envelope and the page context.
  let bytes = 0;
  const maxBytes = LIMITS.bodyBytes - 4_000;
  for (let i = turns.length - 1; i >= 0 && kept.length < LIMITS.turns; i--) {
    const t = turns[i]!;
    const b = enc.encode(JSON.stringify(t.content)).byteLength + 32;
    if (kept.length && (chars + t.content.length > LIMITS.totalChars || bytes + b > maxBytes)) break;
    chars += t.content.length;
    bytes += b;
    kept.unshift(t);
  }
  return kept;
}

/** A chat's title: its first question, on one line. */
export function titleOf(msgs: Msg[]): string {
  const q = msgs.find((m) => m.role === "user")?.text.replace(/\s+/g, " ").trim() ?? "";
  return q.length > 80 ? `${q.slice(0, 79)}…` : q;
}

/** The current chat moved to the front of the earlier ones (when it has a question), capped. */
export function archive(chats: Chat[], msgs: Msg[], now: number, id: string = uid()): Chat[] {
  if (!msgs.some((m) => m.role === "user")) return chats;
  const last = msgs.reduce((t, m) => Math.max(t, m.at ?? 0), 0);
  return [{ id, title: titleOf(msgs), at: last || now, msgs: msgs.slice(-MAX_MSGS) }, ...chats].slice(0, MAX_CHATS);
}

// ---------- storage ----------

interface Legacy {
  tools?: { name?: unknown; label?: unknown }[];
  sources?: unknown[];
}

/** A stored message as this version reads it; anything else is dropped. Earlier shapes are converted. */
function readMsg(v: unknown): Msg | null {
  if (!v || typeof v !== "object") return null;
  const m = v as Msg & Legacy;
  if ((m.role !== "user" && m.role !== "assistant") || typeof m.text !== "string" || typeof m.id !== "string") return null;
  const out: Msg = { ...m };
  delete (out as Legacy).tools;
  if (!Array.isArray(m.steps) && Array.isArray(m.tools))
    out.steps = m.tools
      .filter((t) => typeof t?.label === "string")
      .map((t, i) => ({ id: `old${i}`, tool: String(t.name ?? ""), label: String(t.label), past: String(t.label), status: "done" as const }));
  if (Array.isArray(m.sources)) out.sources = (m.sources as unknown[]).map((x) => (typeof x === "string" ? { name: x } : (x as SourceRef))).filter((x) => x && typeof x.name === "string");
  if (Array.isArray(m.cards)) out.cards = m.cards.filter((c) => c && CARD_KINDS.has(c.kind));
  // A reload mid-answer: what arrived is incomplete.
  if (out.status === "streaming") return endAnswer(out, "error", "The answer was cut off. Try again.");
  return out;
}

export function parseSaved(raw: string | null, legacy: string | null): Saved {
  try {
    if (raw) {
      const v = JSON.parse(raw) as Partial<Saved>;
      const msgs = Array.isArray(v.msgs) ? v.msgs.map(readMsg).filter((m): m is Msg => m !== null).slice(-MAX_MSGS) : [];
      const chats = Array.isArray(v.chats)
        ? v.chats
            .filter((c): c is Chat => !!c && typeof c.id === "string" && typeof c.title === "string" && Array.isArray(c.msgs))
            .map((c) => ({ ...c, at: Number(c.at) || 0, msgs: c.msgs.map(readMsg).filter((m): m is Msg => m !== null).slice(-MAX_MSGS) }))
            .filter((c) => c.msgs.length)
            .slice(0, MAX_CHATS)
        : [];
      return { msgs, chats };
    }
    if (legacy) {
      const v = JSON.parse(legacy) as unknown[];
      return { msgs: Array.isArray(v) ? v.map(readMsg).filter((m): m is Msg => m !== null).slice(-MAX_MSGS) : [], chats: [] };
    }
  } catch {
    /* unreadable: start clean */
  }
  return { msgs: [], chats: [] };
}

export function loadSaved(): Saved {
  try {
    return parseSaved(sessionStorage.getItem(KEY), sessionStorage.getItem(OLD_KEY));
  } catch {
    return { msgs: [], chats: [] };
  }
}

export function storeSaved(s: Saved): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ msgs: s.msgs.slice(-MAX_MSGS), chats: s.chats.slice(0, MAX_CHATS) }));
    sessionStorage.removeItem(OLD_KEY);
  } catch {
    /* private mode or full: the chat just won't survive a reload */
  }
}
