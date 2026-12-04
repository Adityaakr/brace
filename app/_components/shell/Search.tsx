"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Icon } from "../Icon";
import s from "./search.module.css";

interface Index {
  markets: { s: string; n: string; c: string; p: number | null; ch: number | null }[];
  events: { id: string; h: string; t: string; at: number; cat: string; imp: string }[];
}
interface Hit {
  key: string;
  href: string;
  title: string;
  sub: string;
  right?: string;
  tone?: "up" | "down";
  group: "Markets" | "Events" | "Pages";
}

const PAGES: Hit[] = [
  { key: "p:portfolio", href: "/portfolio", title: "Portfolio", sub: "Equity, positions, orders, history, event risk", group: "Pages" },
  { key: "p:events", href: "/events", title: "Event calendar", sub: "Every event that moves a perp", group: "Pages" },
  { key: "p:markets", href: "/markets", title: "All markets", sub: "Every Phoenix perp", group: "Pages" },
  { key: "p:board", href: "/board", title: "Liquidation board", sub: "Open interest one print from liquidation", group: "Pages" },
  { key: "p:receipts", href: "/receipts", title: "Receipts", sub: "What Brace quoted, and what happened", group: "Pages" },
  { key: "p:alerts", href: "/alerts", title: "Alerts", sub: "A heads-up before the print", group: "Pages" },
];

let indexP: Promise<Index> | null = null;
function loadIndex(): Promise<Index> {
  indexP ??= fetch("/api/v1/search")
    .then((r) => (r.ok ? (r.json() as Promise<Index>) : Promise.reject(new Error(String(r.status)))))
    .catch((e) => {
      indexP = null;
      throw e;
    });
  return indexP;
}

const fmtPrice = (p: number) => (p >= 1000 ? p.toLocaleString("en-US", { maximumFractionDigits: 0 }) : p >= 1 ? p.toFixed(2) : p.toPrecision(3));
const fmtDay = (t: number) => new Date(t).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function search(idx: Index | null, q: string, now: number): Hit[] {
  const t = q.trim().toLowerCase();
  const out: Hit[] = [];
  if (idx) {
    const ms = t
      ? idx.markets
          .map((m) => ({ m, score: m.s.toLowerCase() === t ? 0 : m.s.toLowerCase().startsWith(t) ? 1 : m.n.toLowerCase().includes(t) ? 2 : 9 }))
          .filter((x) => x.score < 9)
          .sort((a, b) => a.score - b.score)
          .map((x) => x.m)
      : idx.markets;
    for (const m of ms.slice(0, t ? 8 : 6)) {
      out.push({
        key: `m:${m.s}`,
        href: `/trade/${encodeURIComponent(m.s)}`,
        title: m.s,
        sub: m.n,
        right: m.p == null ? undefined : `${fmtPrice(m.p)}${m.ch == null ? "" : `  ${m.ch >= 0 ? "+" : ""}${(m.ch * 100).toFixed(2)}%`}`,
        tone: m.ch == null ? undefined : m.ch >= 0 ? "up" : "down",
        group: "Markets",
      });
    }
    const es = idx.events.filter((e) => e.at > now - 3600_000 && (!t || e.t.toLowerCase().includes(t) || e.cat.includes(t)));
    for (const e of es.slice(0, t ? 8 : 5)) {
      out.push({ key: `e:${e.id}`, href: e.h, title: e.t, sub: fmtDay(e.at), right: e.imp === "high" ? "High impact" : undefined, group: "Events" });
    }
  }
  for (const p of PAGES) if (!t || p.title.toLowerCase().includes(t)) out.push(p);
  return out;
}

/**
 * The header search: a field that opens a command palette over markets,
 * events and pages. "/" opens it from anywhere (not while typing), arrows
 * move, Enter opens. The index loads once, on first open or hover.
 */
export function Search() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState<Index | null>(null);
  const [failed, setFailed] = useState(false);
  const [sel, setSel] = useState(0);
  const [now, setNow] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const listId = useId();

  const warm = useCallback(() => {
    loadIndex().then(setIdx, () => setFailed(true));
  }, []);

  const show = useCallback(() => {
    setNow(Date.now());
    setOpen(true);
    warm();
  }, [warm]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
      if ((e.key === "/" && !typing) || (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        show();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [show]);

  useEffect(() => {
    if (open) requestAnimationFrame(() => input.current?.focus());
  }, [open]);

  const hits = useMemo(() => search(idx, q, now), [idx, q, now]);

  function go(h: Hit | undefined) {
    if (!h) return;
    setOpen(false);
    setQ("");
    router.push(h.href);
  }

  return (
    <>
      <button type="button" className={s.field} onClick={show} onPointerEnter={warm} aria-label="Search markets and events" data-testid="search">
        <Icon name="search" size={16} />
        <span className={s.ph}>Search markets, events…</span>
        <kbd className={s.kbd}>/</kbd>
      </button>
      {open ? (
        <div className={s.scrim} onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className={s.palette} role="dialog" aria-modal="true" aria-label="Search">
            <div className={s.inputRow}>
              <Icon name="search" size={18} />
              <input
                ref={input}
                value={q}
                placeholder="SOL, NVDA, CPI, Fed, earnings…"
                aria-controls={listId}
                aria-activedescendant={hits[sel] ? `${listId}-${sel}` : undefined}
                role="combobox"
                aria-expanded="true"
                onChange={(e) => {
                  setQ(e.target.value);
                  setSel(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setOpen(false);
                  else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSel((i) => Math.min(hits.length - 1, i + 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSel((i) => Math.max(0, i - 1));
                  } else if (e.key === "Enter") go(hits[sel]);
                }}
              />
              <kbd className={s.kbd}>esc</kbd>
            </div>
            <ul className={s.list} id={listId} role="listbox">
              {!idx && !failed ? <li className={s.note}>Loading markets and events…</li> : null}
              {failed ? <li className={s.note}>Search is unavailable right now; pages below still work.</li> : null}
              {hits.map((h, i) => (
                <li key={h.key} role="presentation">
                  {i === 0 || hits[i - 1]!.group !== h.group ? <p className={s.group}>{h.group}</p> : null}
                  <button
                    type="button"
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === sel}
                    className={s.hit}
                    onMouseEnter={() => setSel(i)}
                    onClick={() => go(h)}
                  >
                    <span className={s.hitMain}>
                      <strong>{h.title}</strong>
                      <span>{h.sub}</span>
                    </span>
                    {h.right ? (
                      <span className={`num ${s.hitRight}`} data-tone={h.tone}>
                        {h.right}
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
              {idx && !hits.length ? <li className={s.note}>Nothing matches “{q}”.</li> : null}
            </ul>
          </div>
        </div>
      ) : null}
    </>
  );
}
