/**
 * Request validation for Brace AI. Everything from the browser is untrusted:
 * roles are checked, text is stripped of control characters and capped, the
 * history is trimmed to the last turns that fit a fixed budget, and page
 * context ids must look like the ids Brace itself issues.
 */
import type { ChatContext, ChatRequest, ChatTurn } from "./types";

export const LIMITS = {
  /** The newest user question. */
  questionChars: 1_500,
  /** Any earlier turn (assistant answers can be long). */
  turnChars: 6_000,
  /** Every turn together, after trimming. */
  totalChars: 24_000,
  /** Turns kept (oldest dropped first). */
  turns: 16,
  /** Raw body, bytes, before parsing. */
  bodyBytes: 64_000,
} as const;

export type Invalid = { ok: false; code: "bad_request" | "too_long"; message: string };
export type Valid = { ok: true; value: ChatRequest };

// C0/C1 controls except tab and newline; zero-width and bidi overrides that can hide text.
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F​-‏‪-‮⁦-⁩﻿]/g;

/** Plain text, safe to forward: controls removed, CRLF folded, trimmed. */
export function clean(s: string): string {
  return s.replace(/\r\n?/g, "\n").replace(CONTROL, "").trim();
}

const EVENT_ID = /^[a-z0-9][a-z0-9-]{1,80}$/;
const SYMBOL = /^[A-Z0-9]{1,16}$/;
const PATH = /^\/[A-Za-z0-9/_\-.]{0,120}$/;

function context(raw: unknown): ChatContext | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const c = raw as Record<string, unknown>;
  if (c.kind === "event" && typeof c.id === "string" && EVENT_ID.test(c.id)) return { kind: "event", id: c.id };
  if (c.kind === "market" && typeof c.symbol === "string" && SYMBOL.test(c.symbol.toUpperCase())) return { kind: "market", symbol: c.symbol.toUpperCase() };
  if (c.kind === "page" && typeof c.path === "string" && PATH.test(c.path)) return { kind: "page", path: c.path };
  return undefined;
}

export function parseChatRequest(body: unknown): Valid | Invalid {
  if (!body || typeof body !== "object") return { ok: false, code: "bad_request", message: "Send a JSON body with messages." };
  const raw = (body as Record<string, unknown>).messages;
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, code: "bad_request", message: "messages must be a non-empty array." };
  if (raw.length > 64) return { ok: false, code: "too_long", message: "That conversation is too long; start a new one." };

  const turns: ChatTurn[] = [];
  for (const m of raw) {
    if (!m || typeof m !== "object") return { ok: false, code: "bad_request", message: "Each message needs a role and content." };
    const { role, content } = m as Record<string, unknown>;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") {
      return { ok: false, code: "bad_request", message: "Each message needs role user or assistant and string content." };
    }
    const text = clean(content);
    if (!text) continue;
    turns.push({ role, content: text.length > LIMITS.turnChars ? `${text.slice(0, LIMITS.turnChars)}…` : text });
  }
  const last = turns.at(-1);
  if (!last || last.role !== "user") return { ok: false, code: "bad_request", message: "The last message must be the user's question." };
  if (last.content.length > LIMITS.questionChars) {
    return { ok: false, code: "too_long", message: `Keep a question under ${LIMITS.questionChars.toLocaleString("en-US")} characters.` };
  }

  // Keep the newest turns that fit the budget, then make sure the history starts with a user turn.
  const kept: ChatTurn[] = [];
  let total = 0;
  for (let i = turns.length - 1; i >= 0 && kept.length < LIMITS.turns; i--) {
    const t = turns[i]!;
    if (total + t.content.length > LIMITS.totalChars) break;
    total += t.content.length;
    kept.unshift(t);
  }
  while (kept.length && kept[0]!.role !== "user") kept.shift();
  // Same-role neighbours (a failed answer the browser dropped) are merged so roles alternate.
  const merged: ChatTurn[] = [];
  for (const t of kept) {
    const prev = merged.at(-1);
    if (prev && prev.role === t.role) prev.content = prev.content === t.content ? t.content : `${prev.content}\n\n${t.content}`;
    else merged.push({ ...t });
  }

  const ctx = context((body as Record<string, unknown>).context);
  return { ok: true, value: { messages: merged, ...(ctx ? { context: ctx } : {}) } };
}
