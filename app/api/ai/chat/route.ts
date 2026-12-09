import { instrument } from "@/lib/stats/counters";
import Anthropic from "@anthropic-ai/sdk";
import { anthropicCaller, runChat, type RunStats } from "@/lib/ai/agent";
import { aiConfig } from "@/lib/ai/config";
import { aiLimiter, clientIp, hashKey } from "@/lib/ai/limit";
import { errorFor } from "@/lib/ai/errors";
import type { ErrorCode, StreamEvent } from "@/lib/ai/types";
import { LIMITS, parseChatRequest } from "@/lib/ai/validate";
import { aiData } from "../../../_lib/aisource";
import { savedBookAddress } from "../../../_lib/book";

/**
 * POST /api/ai/chat: Brace AI. Body `{ messages: [{role, content}], context? }`,
 * response newline-delimited JSON events (lib/ai/types StreamEvent).
 *
 * Off (404) unless BRACE_AI_ENABLED; 503 without ANTHROPIC_API_KEY. Same-origin
 * only, body and question length capped, rate limited per client and per
 * instance. Logs one line per question with timings, token usage and tool
 * names; never the question, the answer, the key or the client address.
 */
export const maxDuration = 120;
/** The whole answer, every round included: past it the user gets a timeout, not a dead stream. */
const DEADLINE_MS = 100_000;

let client: Anthropic | null = null;
let limiter: ReturnType<typeof aiLimiter> | null = null;

function fail(status: number, code: ErrorCode, message: string, headers: Record<string, string> = {}): Response {
  return Response.json({ error: { code, message } }, { status, headers: { "cache-control": "no-store", ...headers } });
}

/** The body as text, read no further than `limit` bytes (null past it), whatever content-length says. */
async function readCapped(req: Request, limit: number): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const buf = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    buf.set(p, at);
    at += p.byteLength;
  }
  return new TextDecoder().decode(buf);
}

/** Browsers send Sec-Fetch-Site and Origin; a cross-site page cannot spend Brace's key. */
function sameOrigin(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function handlePOST(request: Request) {
  const cfg = aiConfig();
  if (!cfg.enabled) return fail(404, "disabled", "Brace AI is not enabled.");
  if (!cfg.ready) return fail(503, "unavailable", "Brace AI is not configured.");
  if (!sameOrigin(request)) return fail(403, "bad_request", "Cross-site requests are not allowed.");
  if (Number(request.headers.get("content-length") ?? 0) > LIMITS.bodyBytes) return fail(413, "too_long", "That request is too large.");

  const raw = await readCapped(request, LIMITS.bodyBytes).catch(() => "");
  if (raw === null) return fail(413, "too_long", "That request is too large.");
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, "bad_request", "Send a JSON body.");
  }
  const parsed = parseChatRequest(body);
  if (!parsed.ok) return fail(parsed.code === "too_long" ? 413 : 400, parsed.code, parsed.message);

  const ip = clientIp(request.headers);
  limiter ??= aiLimiter({ perMinute: cfg.perMinute, perDay: cfg.perDay, dailyCap: cfg.dailyCap });
  const verdict = limiter(ip);
  if (!verdict.ok) {
    const msg = verdict.scope === "minute" ? "You're asking quickly. Wait a minute and try again." : "You've reached today's Brace AI limit. It resets within a day.";
    return fail(429, "rate_limited", msg, { "retry-after": String(verdict.retryAfter) });
  }

  const book = await savedBookAddress().catch(() => null);
  const now = Date.now();
  const id = crypto.randomUUID().slice(0, 8);
  const ac = new AbortController();
  request.signal.addEventListener("abort", () => ac.abort(), { once: true });
  client ??= new Anthropic({ maxRetries: 1, timeout: 45_000 });
  const enc = new TextEncoder();
  const t0 = performance.now();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (e: StreamEvent) => {
        if (ac.signal.aborted) return;
        try {
          controller.enqueue(enc.encode(`${JSON.stringify(e)}\n`));
        } catch {
          ac.abort();
        }
      };
      emit({ t: "meta", id, model: cfg.model });
      let stats: RunStats | null = null;
      let error: string | undefined;
      let timedOut = false;
      const deadline = setTimeout(() => {
        if (ac.signal.aborted) return;
        emit({ t: "error", code: "busy", message: "That took too long. Try a narrower question." });
        timedOut = true;
        ac.abort();
        // Free the browser now, even if a data read is still running.
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }, DEADLINE_MS);
      try {
        stats = await runChat(parsed.value, { call: anthropicCaller(client!), data: aiData(now, book), config: cfg, now, signedIn: !!book }, emit, ac.signal);
      } catch (err) {
        if (!ac.signal.aborted) {
          const e = errorFor(err);
          error = err instanceof Anthropic.APIError ? `${e.code}:${err.status ?? "?"}` : e.code;
          emit({ t: "error", ...e });
        } else error = timedOut ? "timeout" : "aborted";
      } finally {
        clearTimeout(deadline);
        console.info(
          JSON.stringify({
            evt: "brace_ai",
            id,
            client: hashKey(ip),
            model: cfg.model,
            ms: Math.round(performance.now() - t0),
            turns: parsed.value.messages.length,
            context: parsed.value.context?.kind ?? null,
            signedIn: !!book,
            rounds: stats?.rounds ?? 0,
            tools: stats?.tools ?? [],
            stop: timedOut ? "timeout" : (stats?.stop ?? null),
            usage: stats?.usage ?? null,
            ...(error ? { error } : {}),
          }),
        );
        try {
          controller.close();
        } catch {
          /* already closed by a disconnect */
        }
      }
    },
    cancel() {
      ac.abort();
    },
  });

  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}

export const POST = instrument("ai/chat", handlePOST);
