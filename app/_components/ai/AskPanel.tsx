"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { safeHref } from "@/lib/ai/markdown";
import type { ChatContext, SourceRef, StreamEvent } from "@/lib/ai/types";
import { LIMITS } from "@/lib/ai/validate";
import { brandFor, BRANDS } from "../../_lib/brands";
import { fmtAgo } from "../../_lib/format";
import { SourceBadge, SourceLogo } from "../SourceBadge";
import { Icon } from "../Icon";
import { BraceMark } from "../Brand";
import { Activity } from "./Activity";
import type { OpenRequest } from "./bus";
import { Cards } from "./Cards";
import { applyEvent, archive, endAnswer, historyFor, loadSaved, storeSaved, uid, type Chat, type Msg } from "./chat";
import { Markdown } from "./Markdown";
import { eventQuestions, pageQuestions } from "./pages";
import s from "./ai.module.css";

/**
 * Brace AI's panel: a read-only agent workspace beside the page. An answer
 * shows what the agent did (each data read, timed, from the server's own
 * steps), the answer as it streams, cards built from the data it read, its
 * sources with links, and questions to ask next. Chats live in this browser
 * session only; nothing here can trade.
 */

interface Ctx {
  context: ChatContext;
  label: string;
}

const NARROW = "(max-width: 640px)";
const subscribeNarrow = (cb: () => void) => {
  const mq = window.matchMedia(NARROW);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
const REDUCE = "(prefers-reduced-motion: reduce)";
const MAX_Q = LIMITS.questionChars;
const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/**
 * The one-tap questions for the empty panel, about what the panel was opened
 * on: the opener's own question first, then the event or market by name, the
 * page, or the week.
 */
function suggestions(ctx: Ctx | null, lead: string): string[] {
  let list: string[];
  if (ctx?.context.kind === "page") {
    const q = pageQuestions(ctx.context.path);
    list = [q.prompt, ...q.more];
  } else if (ctx?.context.kind === "event") {
    const q = eventQuestions(ctx.context.id);
    list = [q.prompt, ...q.more, "What else lands the same day?"];
  } else if (ctx?.context.kind === "market") {
    const sym = ctx.context.symbol;
    list = [`How risky is a 20x ${sym} long through the next event?`, `What's the next event that moves ${sym}?`, `What's the highest leverage under 1% liq odds on ${sym}?`, `${sym}: funding, open interest and 24h move`];
  } else {
    const q = pageQuestions("/");
    list = [q.prompt, ...q.more];
  }
  return [...new Set([lead.trim(), ...list].filter(Boolean))].slice(0, 4);
}

/** One citation per source: "phoenix" and "Phoenix market (ANT)" are the same Phoenix mark. */
function uniqueRefs(refs: SourceRef[]): SourceRef[] {
  const out = new Map<string, SourceRef>();
  for (const r of refs) {
    const k = brandFor(r.name)?.name ?? r.name.toLowerCase();
    const had = out.get(k);
    if (!had) out.set(k, r);
    else if (!had.url && r.url) out.set(k, { ...had, url: r.url });
  }
  return [...out.values()];
}

function Citations({ id, refs, onNav }: { id: string; refs: SourceRef[]; onNav: () => void }) {
  const list = uniqueRefs(refs);
  if (!list.length) return null;
  return (
    <div className={s.cites} role="group" aria-labelledby={`${id}-src`}>
      <span className={s.citesHead} id={`${id}-src`}>
        Sources
      </span>
      <ul className={s.citeList}>
        {list.map((r) => {
          const safe = r.url ? safeHref(r.url) : null;
          const brand = brandFor(r.name);
          const href = safe?.href ?? (brand && !safe ? brand.href : null);
          const external = safe ? safe.external : !!href;
          let host = "";
          if (href && external) {
            try {
              host = new URL(href).hostname.replace(/^www\./, "");
            } catch {
              host = "";
            }
          }
          const body = (
            <>
              <SourceBadge source={r.name} />
              {host ? <span className={s.citeHost}>{host}</span> : null}
            </>
          );
          return (
            <li key={r.name}>
              {href && external ? (
                <a className={s.cite} href={href} target="_blank" rel="noopener noreferrer nofollow">
                  {body}
                  <Icon name="external" size={12} />
                </a>
              ) : href ? (
                <Link className={s.cite} href={href} prefetch={false} onClick={onNav}>
                  {body}
                  <Icon name="arrow" size={12} />
                </Link>
              ) : (
                <span className={s.cite}>{body}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Suggestions({ list, onPick, disabled, label }: { list: string[]; onPick: (q: string) => void; disabled: boolean; label: string }) {
  return (
    <ul className={s.suggest} aria-label={label}>
      {list.map((q) => (
        <li key={q}>
          <button type="button" className="press" onClick={() => onPick(q)} disabled={disabled}>
            <span>{q}</span>
            <Icon name="arrow" size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function AskPanel({ open, request, onClose }: { open: boolean; request: (OpenRequest & { n: number }) | null; onClose: () => void }) {
  // The panel only renders in the browser (dynamic, ssr: false), so session storage is readable here.
  const [initial] = useState(loadSaved);
  const [msgs, setMsgs] = useState<Msg[]>(initial.msgs);
  const [chats, setChats] = useState<Chat[]>(initial.chats);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  /** The opener's question ("What does CPI do to my book?"): the first suggestion, never typed in for the user. */
  const [lead, setLead] = useState("");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState(0);
  const [world, setWorld] = useState<boolean | null>(null);
  const [menu, setMenu] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [jump, setJump] = useState(false);
  const narrow = useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW).matches, () => false);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const openerRef = useRef<Element | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  /** Messages sent in this session ease in; restored ones are simply there. */
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    if (!busy) storeSaved({ msgs, chats });
  }, [msgs, chats, busy]);

  // Each open request brings its page context and question (adjusted during render, not in an effect).
  if (request && request.n !== seen) {
    setSeen(request.n);
    if (request.context) setCtx({ context: request.context, label: request.label ?? (request.context.kind === "market" ? request.context.symbol : "This page") });
    else if (request.context === null) setCtx(null);
    setLead(request.prompt ? request.prompt.slice(0, MAX_Q) : "");
  }
  // ...then remember who opened the panel and focus the input (not on phones, where the keyboard would cover the suggestions).
  useEffect(() => {
    if (!request) return;
    openerRef.current = document.activeElement;
    if (window.matchMedia(NARROW).matches) return;
    const f = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(f);
  }, [request]);

  // The header's live pill says which venues this deployment reads live: Phoenix always, World when its feed is on.
  useEffect(() => {
    let off = false;
    fetch("/api/world/status")
      .then((r) => (r.ok ? (r.json() as Promise<{ state?: string }>) : null))
      .then((j) => {
        if (!off) setWorld(j?.state === "live");
      })
      .catch(() => {
        if (!off) setWorld(false);
      });
    return () => {
      off = true;
    };
  }, []);

  const close = useCallback(() => {
    setMenu(false);
    onClose();
    const el = openerRef.current;
    if (el instanceof HTMLElement) el.focus();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (menu) setMenu(false);
      else close();
    };
    window.addEventListener("keydown", onKey);
    // Phones: the panel is the screen, so the page under it must not scroll.
    const prev = narrow ? document.body.style.overflow : null;
    if (narrow) document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      if (prev !== null) document.body.style.overflow = prev;
    };
  }, [open, close, narrow, menu]);

  // The history menu takes focus on its first chat, closes on any press outside it, and hands focus back.
  useEffect(() => {
    if (!menu) return;
    const wrap = menuRef.current;
    wrap?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onDown = (e: PointerEvent) => {
      if (wrap && !wrap.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      if (wrap?.contains(document.activeElement)) wrap.querySelector<HTMLElement>("button")?.focus();
    };
  }, [menu]);
  const onMenuKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const to = e.key === "ArrowDown" ? (i + 1) % items.length : e.key === "ArrowUp" ? (i - 1 + items.length) % items.length : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : -1;
    if (to < 0 || !items.length) return;
    e.preventDefault();
    items[to]!.focus();
  };

  // Follow the answer while it streams, unless the reader scrolled up; then offer a way back down.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (stick.current) el.scrollTop = el.scrollHeight;
    else if (el.scrollHeight - el.scrollTop - el.clientHeight >= 48) setJump(true);
  }, [msgs]);
  // Opening the panel lands on the latest message.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!open || !el) return;
    stick.current = true;
    el.scrollTop = el.scrollHeight;
    setJump(false);
  }, [open]);

  // The input grows with its text (CSS field-sizing where supported; measured here elsewhere), up to its max height.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el || (typeof CSS !== "undefined" && CSS.supports("field-sizing", "content"))) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [input]);

  const toLatest = () => {
    const el = listRef.current;
    if (!el) return;
    stick.current = true;
    setJump(false);
    el.scrollTo({ top: el.scrollHeight, behavior: window.matchMedia(REDUCE).matches ? "auto" : "smooth" });
  };

  const patch = (id: string, f: (m: Msg) => Msg) => setMsgs((ms) => ms.map((m) => (m.id === id ? f(m) : m)));

  const send = useCallback(
    async (q: string, drop: string[] = []) => {
      const question = q.trim().slice(0, MAX_Q);
      if (!question || busy) return;
      const now = Date.now();
      const user: Msg = { id: uid(), role: "user", text: question, at: now };
      const aid = uid();
      setFresh((f) => new Set(f).add(user.id).add(aid));
      const base = msgs.filter((m) => !drop.includes(m.id));
      const history = historyFor([...base, user]);
      setMsgs([...base, user, { id: aid, role: "assistant", text: "", status: "streaming", at: now }]);
      setInput("");
      setBusy(true);
      setMenu(false);
      stick.current = true;
      setJump(false);
      const ac = new AbortController();
      abortRef.current = ac;

      // Text arrives token by token; paint at most once a frame. Every other event lands at once, after the text before it.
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
          return;
        }
        if (raf) cancelAnimationFrame(raf);
        flush();
        patch(aid, (m) => applyEvent(m, e));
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
        patch(aid, (m) => (m.status === "streaming" ? endAnswer(m, "error", "The answer was cut off. Try again.") : m));
      } catch (err) {
        if (raf) cancelAnimationFrame(raf);
        flush();
        if (ac.signal.aborted) patch(aid, (m) => (m.status === "streaming" ? endAnswer(m, "stopped") : m));
        else patch(aid, (m) => endAnswer(m, "error", err instanceof Error && err.message ? err.message : "Brace AI could not answer. Try again."));
      } finally {
        patch(aid, (m) => (m.ms === undefined && m.at ? { ...m, ms: Date.now() - m.at } : m));
        abortRef.current = null;
        setBusy(false);
      }
    },
    [busy, msgs, ctx],
  );

  /** The chat as it stands, with an answer still streaming closed off as stopped. */
  const settled = () => msgs.map((m) => (m.status === "streaming" ? endAnswer(m, "stopped") : m));
  const stop = () => abortRef.current?.abort();
  const reset = () => {
    abortRef.current?.abort();
    setChats((c) => archive(c, settled(), Date.now()));
    setMsgs([]);
    setInput("");
    setMenu(false);
    inputRef.current?.focus();
  };
  const openChat = (chat: Chat) => {
    abortRef.current?.abort();
    setChats((c) => archive(c.filter((x) => x.id !== chat.id), settled(), Date.now()));
    setMsgs(chat.msgs);
    setMenu(false);
    stick.current = true;
  };
  const retry = (aid: string) => {
    const i = msgs.findIndex((m) => m.id === aid);
    const q = msgs[i - 1];
    if (!q || q.role !== "user") return;
    void send(q.text, [aid, q.id]);
  };
  const copy = (m: Msg) => {
    void navigator.clipboard
      ?.writeText(m.text)
      .then(() => {
        setCopied(m.id);
        window.setTimeout(() => setCopied((c) => (c === m.id ? null : c)), 1600);
      })
      .catch(() => {});
  };
  const onNav = () => {
    if (narrow) onClose();
  };

  const empty = msgs.length === 0;
  const left = MAX_Q - input.length;
  let lastAnswer: string | undefined;
  for (const m of msgs) if (m.role === "assistant") lastAnswer = m.id;
  const venues = world ? "Phoenix + World" : "Phoenix";

  return (
    <aside className={s.panel} data-open={open ? "" : undefined} role="dialog" aria-modal={narrow ? "true" : "false"} aria-label="Brace AI" aria-hidden={!open} inert={!open}>
      <header className={s.head}>
        <span className={s.mark} aria-hidden="true">
          <BraceMark size={14} />
        </span>
        <span className={s.headText}>
          <span className={s.titleRow}>
            <strong>Brace AI</strong>
            <span className={s.pill} title={`Answers read live ${venues} data, the event calendar and Brace's liq-odds model`}>
              <span className="live-dot" aria-hidden="true" />
              <span>
                Live<span className={s.pillVenues}> · {venues}</span>
              </span>
            </span>
          </span>
          <span className={s.sub}>{ctx ? `About ${ctx.label}` : "Markets, events and liq odds"} · read-only</span>
        </span>
        {chats.length ? (
          <div className={s.menuWrap} ref={menuRef}>
            <button type="button" className={s.iconBtn} onClick={() => setMenu((v) => !v)} aria-label="Earlier chats" aria-haspopup="menu" aria-expanded={menu} title="Earlier chats">
              <Icon name="history" size={18} />
            </button>
            {menu ? (
              <div className={s.menu} role="menu" aria-label="Earlier chats in this browser session" onKeyDown={onMenuKey}>
                <p className={s.menuHead}>Earlier chats · this browser session</p>
                {chats.map((c) => (
                  <button key={c.id} type="button" role="menuitem" className={s.menuItem} onClick={() => openChat(c)}>
                    <span className={s.menuTitle}>{c.title || "Untitled chat"}</span>
                    <span className={s.menuMeta}>
                      {c.msgs.filter((m) => m.role === "user").length} {c.msgs.filter((m) => m.role === "user").length === 1 ? "question" : "questions"} ·{" "}
                      {fmtAgo(new Date(c.at).toISOString())}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        <button type="button" className={s.iconBtn} onClick={reset} aria-label="New chat" title="New chat">
          <Icon name="plus" size={18} />
        </button>
        <button type="button" className={s.iconBtn} onClick={close} aria-label="Close Brace AI" title="Close (Esc)">
          <Icon name="close" size={18} />
        </button>
      </header>

      <div className={s.body}>
        <div
          className={s.list}
          ref={listRef}
          aria-busy={busy}
          onScroll={(e) => {
            const el = e.currentTarget;
            const at = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
            stick.current = at;
            if (jump === at) setJump(!at);
          }}
        >
          {empty ? (
            <div className={s.welcome}>
              <p className={s.lead}>
                Answers from live Phoenix markets{world ? ", World's rounds" : ""}, the event calendar and Brace&apos;s liq-odds model, with every source named.
              </p>
              <ul className={s.reads} aria-label="What Brace AI reads">
                <li>
                  <SourceBadge source="phoenix" label="Phoenix" />
                </li>
                {world ? (
                  <li>
                    <SourceBadge source="world" label="World" />
                  </li>
                ) : null}
                <li>
                  <Icon name="calendar" size={13} />
                  Calendar
                </li>
                <li>
                  <Icon name="odds" size={13} />
                  Liq-odds model
                </li>
                <li>
                  <SourceLogo brand={BRANDS.jupiter} alt="" />
                  Odds data
                </li>
              </ul>
              <p className={s.suggestHead}>{ctx ? `Suggested for ${ctx.label}` : "Suggested"}</p>
              <Suggestions list={suggestions(ctx, lead)} onPick={(q) => void send(q)} disabled={busy} label="Suggested questions" />
            </div>
          ) : (
            msgs.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className={`${s.user}${fresh.has(m.id) ? " swap" : ""}`} title={m.at ? CLOCK.format(m.at) : undefined}>
                  {m.text}
                </div>
              ) : (
                <article key={m.id} className={`${s.answer}${fresh.has(m.id) ? " swap" : ""}`} aria-label="Brace AI's answer" aria-busy={m.status === "streaming"}>
                  <header className={s.answerHead}>
                    <span className={s.avatar} aria-hidden="true">
                      <BraceMark size={10} />
                    </span>
                    <span className={s.who}>Brace AI</span>
                    {m.at ? (
                      <time className={s.time} dateTime={new Date(m.at).toISOString()}>
                        {CLOCK.format(m.at)}
                      </time>
                    ) : null}
                  </header>
                  <Activity id={m.id} steps={m.steps ?? []} streaming={m.status === "streaming"} writing={!!m.text} since={m.at ?? 0} ms={m.ms} />
                  {m.text ? <Markdown text={m.text} onNav={onNav} streaming={m.status === "streaming"} /> : null}
                  {m.cards?.length ? <Cards cards={m.cards} onNav={onNav} /> : null}
                  {m.sources?.length && m.status === "done" ? <Citations id={m.id} refs={m.sources} onNav={onNav} /> : null}
                  {m.status === "stopped" ? <p className={s.note}>Stopped.</p> : null}
                  {m.stop === "max_tokens" ? <p className={s.note}>The answer hit its length limit; ask a narrower question for the rest.</p> : null}
                  {m.status === "error" ? (
                    <p className={s.err} role="alert">
                      {m.error}
                    </p>
                  ) : null}
                  {m.status !== "streaming" ? (
                    <div className={s.actions}>
                      {m.text && m.status !== "error" ? (
                        <button type="button" className={`${s.action} press`} onClick={() => copy(m)} aria-label="Copy the answer">
                          <Icon name={copied === m.id ? "check" : "copy"} size={14} />
                          {copied === m.id ? (
                            <span key="c" className="toast-in">
                              Copied
                            </span>
                          ) : (
                            <span>Copy</span>
                          )}
                        </button>
                      ) : null}
                      {m.id === lastAnswer ? (
                        <button type="button" className={`${s.action} press`} onClick={() => retry(m.id)} disabled={busy} aria-label={m.status === "error" ? "Try again" : "Ask again"}>
                          <Icon name="retry" size={14} />
                          <span>{m.status === "error" ? "Try again" : "Retry"}</span>
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {m.id === lastAnswer && m.status === "done" && !busy && m.next?.length ? (
                    <div className={`${s.next} swap`}>
                      <p className={s.suggestHead}>Ask next</p>
                      <Suggestions list={m.next} onPick={(q) => void send(q)} disabled={busy} label="Follow-up questions" />
                    </div>
                  ) : null}
                </article>
              ),
            )
          )}
        </div>
        <button type="button" className={s.jump} data-show={jump ? "" : undefined} onClick={toLatest} aria-label="Jump to the latest message" tabIndex={jump ? 0 : -1} aria-hidden={!jump}>
          <Icon name="down" size={14} />
          Latest
        </button>
      </div>

      <form
        className={s.compose}
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <div className={s.box}>
          {ctx ? (
            <span className={s.ctx}>
              <span className={s.ctxLabel}>About</span>
              <b>{ctx.label}</b>
              <button type="button" onClick={() => setCtx(null)} aria-label={`Remove context: ${ctx.label}`} title="Ask without this context">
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
              <button type="button" className={`${s.sendBtn} press`} data-stop="" onClick={stop} aria-label="Stop the answer" title="Stop">
                <Icon name="stop" size={16} />
              </button>
            ) : (
              <button type="submit" className={`${s.sendBtn} press`} disabled={!input.trim()} aria-label="Send" title="Send (Enter) · new line (Shift+Enter)">
                <Icon name="send" size={18} />
              </button>
            )}
          </div>
        </div>
        <p className={s.fine}>
          {left < 200 ? <span className={s.left}>{left} characters left · </span> : null}
          Modeled numbers from live data, not financial advice. Brace AI can read, never trade.
        </p>
      </form>
    </aside>
  );
}
