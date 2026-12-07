"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { parseMarkdown, type Block, type Inline } from "@/lib/ai/markdown";
import type { Card, ChatContext, ChatTurn, StreamEvent } from "@/lib/ai/types";
import { LIMITS } from "@/lib/ai/validate";
import { band } from "../../_lib/format";
import { brandFor } from "../../_lib/brands";
import { SourceBadge, SourceList } from "../SourceBadge";
import { Icon } from "../Icon";
import { BraceMark } from "../Brand";
import { ThinkingLive, ThinkingSummary } from "./Thinking";
import type { OpenRequest } from "./bus";
import { eventQuestions, pageQuestions } from "./pages";
import s from "./ai.module.css";

interface ToolStep {
  name: string;
  label: string;
}
interface Msg {
  id: string;
  role: "user" | "assistant";
  text: string;
  tools?: ToolStep[];
  cards?: Card[];
  sources?: string[];
  status?: "streaming" | "done" | "error" | "stopped";
  error?: string;
  stop?: string;
  /** When the question was sent (epoch ms), and how long the answer took. */
  at?: number;
  ms?: number;
}
interface Ctx {
  context: ChatContext;
  label: string;
}

const STORE = "brace-ai:v1";
const NARROW = "(max-width: 640px)";
const subscribeNarrow = (cb: () => void) => {
  const mq = window.matchMedia(NARROW);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
const MAX_Q = LIMITS.questionChars;
const REFUSED = "I can't help with that one. Ask me about markets, events, liq odds or how Brace works.";

/** One mark per source: "phoenix" and "Phoenix market (ANT)" are the same Phoenix mark. */
function uniqueSources(names: string[]): string[] {
  const seen = new Set<string>();
  return names.filter((n) => {
    const k = brandFor(n)?.name ?? n.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * What the next question sends: questions and finished answers (a declined one as its plain sentence),
 * newest first within the server's budget, so a long chat never grows past what the route accepts.
 */
function historyFor(list: Msg[]): ChatTurn[] {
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
const uid = () => Math.random().toString(36).slice(2, 10);

function load(): Msg[] {
  try {
    const raw = sessionStorage.getItem(STORE);
    const v = raw ? (JSON.parse(raw) as Msg[]) : [];
    return Array.isArray(v) ? v.filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.text === "string").slice(-40) : [];
  } catch {
    return [];
  }
}
function save(msgs: Msg[]) {
  try {
    sessionStorage.setItem(STORE, JSON.stringify(msgs.slice(-40)));
  } catch {
    /* private mode or full: the chat just won't survive a reload */
  }
}

/**
 * The one-tap questions for the empty panel, about what the panel was opened
 * on: the event or market by name, the page, or the week. The question already
 * waiting in the input is left out so no button repeats it.
 */
function suggestions(ctx: Ctx | null, draft: string): string[] {
  let list: string[];
  if (ctx?.context.kind === "page") {
    const q = pageQuestions(ctx.context.path);
    list = [q.prompt, ...q.more];
  } else if (ctx?.context.kind === "event") {
    const q = eventQuestions(ctx.context.id);
    list = [q.prompt, ...q.more, "What else lands the same day?"];
  } else if (ctx?.context.kind === "market") {
    const sym = ctx.context.symbol;
    list = [`What's the next event that moves ${sym}?`, `How risky is a 20x ${sym} long through it?`, `What's the highest leverage under 1% liq odds on ${sym}?`, `${sym}: funding, open interest and 24h move`];
  } else {
    const q = pageQuestions("/");
    list = [q.prompt, ...q.more];
  }
  const d = draft.trim();
  return list.filter((q) => q !== d).slice(0, 4);
}

// ---------- rendering ----------

function InlineView({ nodes, onNav }: { nodes: Inline[]; onNav: () => void }) {
  return (
    <>
      {nodes.map((n, i) => {
        switch (n.k) {
          case "text":
            return <Fragment key={i}>{n.v}</Fragment>;
          case "b":
            return (
              <strong key={i}>
                <InlineView nodes={n.c} onNav={onNav} />
              </strong>
            );
          case "i":
            return (
              <em key={i}>
                <InlineView nodes={n.c} onNav={onNav} />
              </em>
            );
          case "code":
            return <code key={i}>{n.v}</code>;
          case "link":
            return n.external ? (
              <a key={i} href={n.href} target="_blank" rel="noopener noreferrer nofollow">
                <InlineView nodes={n.c} onNav={onNav} />
              </a>
            ) : (
              <Link key={i} href={n.href} prefetch={false} onClick={onNav}>
                <InlineView nodes={n.c} onNav={onNav} />
              </Link>
            );
        }
      })}
    </>
  );
}

function Markdown({ text, onNav }: { text: string; onNav: () => void }) {
  const blocks = useMemo<Block[]>(() => parseMarkdown(text), [text]);
  return (
    <div className={s.md}>
      {blocks.map((b, i) => {
        if (b.k === "p")
          return (
            <p key={i}>
              <InlineView nodes={b.c} onNav={onNav} />
            </p>
          );
        if (b.k === "table")
          return (
            <div key={i} className={s.tableWrap}>
              <table>
                <thead>
                  <tr>
                    {b.head.map((c, j) => (
                      <th key={j}>
                        <InlineView nodes={c} onNav={onNav} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((r, j) => (
                    <tr key={j}>
                      {r.map((c, k) => (
                        <td key={k}>
                          <InlineView nodes={c} onNav={onNav} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        const L = b.k === "ol" ? "ol" : "ul";
        return (
          <L key={i}>
            {b.items.map((it, j) => (
              <li key={j}>
                <InlineView nodes={it} onNav={onNav} />
              </li>
            ))}
          </L>
        );
      })}
    </div>
  );
}

const pctText = (p: number) => (p <= 0 ? "<0.01%" : p < 0.0001 ? "<0.01%" : p < 0.01 ? `${(p * 100).toFixed(2)}%` : p < 0.1 ? `${(p * 100).toFixed(1)}%` : `${Math.round(p * 100)}%`);
const ET = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const ET_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric" });
const priceText = (v: number) => (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v >= 1 ? v.toFixed(2) : v.toPrecision(3));

function CardView({ c, onNav }: { c: Card; onNav: () => void }) {
  if (c.kind === "event") {
    const at = Date.parse(c.at);
    return (
      <Link href={c.href} prefetch={false} className={s.card} onClick={onNav}>
        <span className={s.cardTop}>
          <span className="imp" data-imp={c.impact} aria-label={`${c.impact} impact`}>
            <i />
            <i />
            <i />
          </span>
          <span className={s.cardWhen}>{Number.isFinite(at) ? (c.timeKnown ? `${ET.format(at)} ET` : ET_DAY.format(at)) : ""}</span>
        </span>
        <span className={s.cardTitle}>{c.title}</span>
        {c.crowd ? <span className={s.cardCrowd}>{c.crowd}</span> : null}
        {c.lead ? (
          <span className={s.cardMeta}>
            <b>{c.lead.symbol}</b> ±{(c.lead.move * 100).toFixed(1)}%
            {c.lead.odds20 !== null ? (
              <span data-band={band(c.lead.odds20)} className={s.cardOdds}>
                {pctText(c.lead.odds20)} at 20x
              </span>
            ) : null}
          </span>
        ) : null}
      </Link>
    );
  }
  return (
    <Link href={c.href} prefetch={false} className={s.card} onClick={onNav}>
      <span className={s.cardTop}>
        <b className={s.cardSym}>{c.symbol}</b>
        <span className={s.cardWhen}>{c.name}</span>
      </span>
      <span className={s.cardTitle}>
        {c.mark !== null ? priceText(c.mark) : "—"}
        {c.change24h !== null ? (
          <span className={c.change24h >= 0 ? "up" : "down"}>
            {" "}
            {c.change24h >= 0 ? "+" : ""}
            {(c.change24h * 100).toFixed(1)}%
          </span>
        ) : null}
      </span>
      {c.odds20 !== null && c.nextEvent ? (
        <span className={s.cardMeta}>
          <span data-band={band(c.odds20)} className={s.cardOdds}>
            {pctText(c.odds20)} at 20x
          </span>
          <span className={s.dim}>worst side, through {c.nextEvent.title}</span>
        </span>
      ) : null}
    </Link>
  );
}

// ---------- the panel ----------

export default function AskPanel({ open, request, onClose }: { open: boolean; request: (OpenRequest & { n: number }) | null; onClose: () => void }) {
  // The panel only renders in the browser (dynamic, ssr: false), so session storage is readable here.
  const [msgs, setMsgs] = useState<Msg[]>(load);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState(0);
  // The last question a page filled in, so the next one replaces it but never a typed draft.
  const [filled, setFilled] = useState("");
  const narrow = useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW).matches, () => false);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const openerRef = useRef<Element | null>(null);
  const stick = useRef(true);

  useEffect(() => {
    if (!busy) save(msgs);
  }, [msgs, busy]);

  // Each open request brings its page context and prompt (adjusted during render, not in an effect).
  if (request && request.n !== seen) {
    setSeen(request.n);
    if (request.context) setCtx({ context: request.context, label: request.label ?? (request.context.kind === "market" ? request.context.symbol : "This page") });
    else if (request.context === null) setCtx(null);
    if (request.prompt && (!input.trim() || input === filled)) {
      const q = request.prompt.slice(0, MAX_Q);
      setInput(q);
      setFilled(q);
    }
  }
  // ...then remember who opened the panel and focus the input.
  useEffect(() => {
    if (!request) return;
    openerRef.current = document.activeElement;
    const f = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(f);
  }, [request]);

  const close = useCallback(() => {
    onClose();
    const el = openerRef.current;
    if (el instanceof HTMLElement) el.focus();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    // Phones: the panel is the screen, so the page under it must not scroll.
    const prev = narrow ? document.body.style.overflow : null;
    if (narrow) document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      if (prev !== null) document.body.style.overflow = prev;
    };
  }, [open, close, narrow]);

  // Follow the answer while it streams, unless the reader scrolled up.
  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [msgs]);

  const patch = (id: string, f: (m: Msg) => Msg) => setMsgs((ms) => ms.map((m) => (m.id === id ? f(m) : m)));

  const send = useCallback(
    async (q: string, drop: string[] = []) => {
      const question = q.trim().slice(0, MAX_Q);
      if (!question || busy) return;
      const user: Msg = { id: uid(), role: "user", text: question };
      const aid = uid();
      const history = historyFor([...msgs.filter((m) => !drop.includes(m.id)), user]);
      setMsgs((ms) => [...ms.filter((m) => !drop.includes(m.id)), user, { id: aid, role: "assistant", text: "", tools: [], status: "streaming", at: Date.now() }]);
      setInput("");
      setBusy(true);
      stick.current = true;
      const ac = new AbortController();
      abortRef.current = ac;

      // Text arrives token by token; paint at most once a frame.
      let pending = "";
      let raf = 0;
      const flush = () => {
        raf = 0;
        if (!pending) return;
        const d = pending;
        pending = "";
        patch(aid, (m) => ({ ...m, text: m.text + d }));
      };
      const handle = (e: StreamEvent) => {
        if (e.t === "text") {
          pending += e.d;
          raf ||= requestAnimationFrame(flush);
        } else if (e.t === "tool") patch(aid, (m) => ({ ...m, tools: [...(m.tools ?? []), { name: e.name, label: e.label }] }));
        else if (e.t === "cards") {
          flush();
          patch(aid, (m) => ({ ...m, cards: e.cards }));
        } else if (e.t === "sources") {
          patch(aid, (m) => ({ ...m, sources: e.sources }));
        } else if (e.t === "done") {
          flush();
          // A declined answer is replaced by one plain sentence, not kept half-written.
          patch(aid, (m) => (e.stop === "refusal" ? { ...m, text: REFUSED, cards: undefined, sources: undefined, status: "done", stop: e.stop } : { ...m, status: "done", stop: e.stop }));
        } else if (e.t === "error") {
          flush();
          patch(aid, (m) => ({ ...m, status: "error", error: e.message }));
        }
      };

      try {
        const res = await fetch("/api/ai/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ messages: history, ...(ctx ? { context: ctx.context } : {}) }),
          signal: ac.signal,
        });
        if (!res.ok || !res.body) {
          const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
          throw new Error(j?.error?.message ?? "Brace AI is unavailable right now.");
        }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            if (line) handle(JSON.parse(line) as StreamEvent);
          }
        }
        if (raf) cancelAnimationFrame(raf);
        flush();
        // The stream ended without `done`: whatever arrived is incomplete, so it is shown as cut off
        // and left out of the history the next question sends.
        patch(aid, (m) => (m.status === "streaming" ? { ...m, status: "error", error: "The answer was cut off. Try again." } : m));
      } catch (err) {
        if (raf) cancelAnimationFrame(raf);
        flush();
        if (ac.signal.aborted) patch(aid, (m) => ({ ...m, status: "stopped" }));
        else patch(aid, (m) => ({ ...m, status: "error", error: err instanceof Error && err.message ? err.message : "Brace AI could not answer. Try again." }));
      } finally {
        patch(aid, (m) => (m.ms === undefined && m.at ? { ...m, ms: Date.now() - m.at } : m));
        abortRef.current = null;
        setBusy(false);
      }
    },
    [busy, msgs, ctx],
  );

  const stop = () => abortRef.current?.abort();
  const reset = () => {
    abortRef.current?.abort();
    setMsgs([]);
    setCtx(null);
    setInput("");
    try {
      sessionStorage.removeItem(STORE);
    } catch {
      /* ignore */
    }
    inputRef.current?.focus();
  };
  const retry = (aid: string) => {
    const i = msgs.findIndex((m) => m.id === aid);
    const q = msgs[i - 1];
    if (!q || q.role !== "user") return;
    void send(q.text, [aid, q.id]);
  };
  const onNav = () => {
    if (narrow) onClose();
  };

  const empty = msgs.length === 0;
  const left = MAX_Q - input.length;

  return (
    <aside className={s.panel} data-open={open ? "" : undefined} role="dialog" aria-modal={narrow ? "true" : "false"} aria-label="Brace AI" aria-hidden={!open} inert={!open}>
      <header className={s.head}>
        <span className={s.mark} aria-hidden="true">
          <BraceMark size={14} />
        </span>
        <span className={s.headText}>
          <strong>Brace AI</strong>
          <span>Live Phoenix and calendar data · read-only</span>
        </span>
        <button type="button" className={s.iconBtn} onClick={reset} aria-label="New chat" title="New chat">
          <Icon name="plus" size={18} />
        </button>
        <button type="button" className={s.iconBtn} onClick={close} aria-label="Close Brace AI" title="Close (Esc)">
          <Icon name="close" size={18} />
        </button>
      </header>

      <div
        className={s.list}
        ref={listRef}
        aria-busy={busy}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
      >
        {empty ? (
          <div className={s.welcome}>
            <p className={s.hello}>{ctx ? `Ask about ${ctx.label}` : "Ask about markets, events and liq odds"}</p>
            <p className={s.helloSub}>
              Every answer is read live, not remembered: Phoenix markets and positions, World&apos;s live rounds, Brace&apos;s event calendar and liq-odds model, and
              the crowd&apos;s odds as data (Jupiter first), with each source named.
            </p>
            <ul className={s.reads} aria-label="What Brace AI reads">
              <li>
                <SourceBadge source="phoenix" label="Phoenix perps" />
              </li>
              <li>
                <SourceBadge source="world" label="World markets" />
              </li>
              <li>Event calendar</li>
              <li>Liq-odds model</li>
              <li>Odds data</li>
            </ul>
            <p className={s.suggestHead}>{ctx ? `Suggested for ${ctx.label}` : "Suggested"}</p>
            <div className={s.suggest}>
              {suggestions(ctx, input).map((q) => (
                <button key={q} type="button" onClick={() => void send(q)} disabled={busy}>
                  {q}
                  <Icon name="arrow" size={14} />
                </button>
              ))}
            </div>
          </div>
        ) : (
          msgs.map((m) =>
            m.role === "user" ? (
              <div key={m.id} className={s.user}>
                {m.text}
              </div>
            ) : (
              <div key={m.id} className={s.answer} aria-live={m.status === "streaming" ? "off" : undefined}>
                {m.status === "streaming" ? (
                  <ThinkingLive since={m.at ?? 0} steps={(m.tools ?? []).map((t) => t.label)} writing={!!m.text} />
                ) : (
                  <ThinkingSummary steps={(m.tools ?? []).map((t) => t.label)} sources={m.status === "done" && m.stop !== "refusal" ? uniqueSources(m.sources ?? []) : []} ms={m.ms} />
                )}
                {m.text ? <Markdown text={m.text} onNav={onNav} /> : null}
                {m.cards?.length ? (
                  <div className={s.cards}>
                    {m.cards.map((c) => (
                      <CardView key={c.kind === "event" ? `e${c.id}` : `m${c.symbol}`} c={c} onNav={onNav} />
                    ))}
                  </div>
                ) : null}
                {m.sources?.length && m.status === "done" ? (
                  <p className={s.sources}>
                    Sources: <SourceList items={uniqueSources(m.sources).map((x) => ({ source: x }))} />
                  </p>
                ) : null}
                {m.status === "stopped" ? <p className={s.note}>Stopped.</p> : null}
                {m.stop === "max_tokens" ? <p className={s.note}>The answer hit its length limit; ask a narrower question for the rest.</p> : null}
                {m.status === "error" ? (
                  <p className={s.err} role="alert">
                    {m.error}{" "}
                    <button type="button" onClick={() => retry(m.id)} disabled={busy}>
                      Try again
                    </button>
                  </p>
                ) : null}
              </div>
            ),
          )
        )}
      </div>

      <form
        className={s.compose}
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        {ctx ? (
          <span className={s.ctx}>
            About: <b>{ctx.label}</b>
            <button type="button" onClick={() => setCtx(null)} aria-label="Remove page context">
              <Icon name="close" size={12} />
            </button>
          </span>
        ) : null}
        <div className={s.inputRow}>
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value.slice(0, MAX_Q))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send(input);
              }
            }}
            rows={1}
            placeholder={ctx ? `Ask about ${ctx.label}…` : "Ask about markets, events, liq odds…"}
            aria-label="Your question"
            maxLength={MAX_Q}
          />
          {busy ? (
            <button type="button" className={s.sendBtn} onClick={stop} aria-label="Stop the answer" title="Stop">
              <Icon name="stop" size={16} />
            </button>
          ) : (
            <button type="submit" className={s.sendBtn} disabled={!input.trim()} aria-label="Send" title="Send (Enter)">
              <Icon name="send" size={18} />
            </button>
          )}
        </div>
        <p className={s.fine}>
          {left < 200 ? <span className={s.left}>{left} characters left · </span> : null}
          Modeled numbers from live data, not financial advice. Brace AI can read, never trade.
        </p>
      </form>
    </aside>
  );
}
