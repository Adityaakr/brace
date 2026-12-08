"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Icon, type IconName } from "../Icon";
import { MarketLogo } from "../markets/MarketLogo";
import {
  addRecent,
  buildSections,
  countdown,
  flatten,
  fmtChange,
  fmtDay,
  fmtPrice,
  highlight,
  moveSelection,
  parseRecent,
  RECENT_KEY,
  type Hit,
  type SearchIndex,
} from "./palette";
import s from "./search.module.css";

let indexP: Promise<SearchIndex> | null = null;
/** The index, once per visit. A partial answer (a cold server: no prices yet, or World without odds) is read again on the next open after 10 s. */
function loadIndex(): Promise<SearchIndex> {
  indexP ??= fetch("/api/v1/search")
    .then((r) => (r.ok ? (r.json() as Promise<SearchIndex>) : Promise.reject(new Error(String(r.status)))))
    .then((idx) => {
      if (idx.markets.every((m) => m.p == null) || idx.world?.some((w) => !w.o)) setTimeout(() => (indexP = null), 10_000);
      return idx;
    })
    .catch((e) => {
      indexP = null;
      throw e;
    });
  return indexP;
}

/* 24 hourly closes per market (GET /api/v1/sparks), fetched once per symbol per visit; an empty answer (a cold server) is retried after 30 s. */
const sparkCache = new Map<string, number[]>();
const sparkMiss = new Map<string, number>();
function useSparks(symbols: string[], epoch: number): Map<string, number[]> {
  const [, bump] = useState(0);
  const key = symbols.join(",");
  useEffect(() => {
    const now = Date.now();
    const need = key.split(",").filter((x) => x && !sparkCache.has(x) && now - (sparkMiss.get(x) ?? 0) > 30_000);
    if (!need.length) return;
    const ac = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/v1/sparks?s=${need.map(encodeURIComponent).join(",")}`, { signal: ac.signal })
        .then((r) => (r.ok ? r.json() : {}))
        .then((j: Record<string, number[]>) => {
          for (const x of need) {
            const pts = j[x] ?? [];
            if (pts.length > 1) sparkCache.set(x, pts);
            else sparkMiss.set(x, Date.now());
          }
          bump((n) => n + 1);
        })
        .catch(() => undefined);
    }, 150);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
    // `epoch` (each open, then every 30 s) retries the symbols that came back empty.
  }, [key, epoch]);
  return sparkCache;
}

const CAT_ICON: Record<string, IconName> = {
  rates: "bank",
  inflation: "percent",
  "jobs-growth": "briefcase",
  supply: "layers",
  earnings: "receipt",
  crypto: "coin",
  hours: "clock",
  commodities: "drop",
  politics: "flag",
  sports: "target",
};
const CAT_LABEL: Record<string, string> = {
  rates: "Rates",
  inflation: "Inflation",
  "jobs-growth": "Jobs & growth",
  supply: "Supply",
  earnings: "Earnings",
  crypto: "Crypto",
  hours: "Market hours",
  commodities: "Commodities",
  politics: "Politics",
  sports: "Sports",
};

function readRecent(): string | null {
  try {
    return localStorage.getItem(RECENT_KEY);
  } catch {
    return null; // private mode
  }
}

function Marked({ text, q }: { text: string; q: string }) {
  return (
    <>
      {highlight(text, q).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
    </>
  );
}

function Spark({ pts }: { pts: number[] | undefined }) {
  if (!pts || pts.length < 2) return <span className={s.sparkEmpty} aria-hidden="true" />;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of pts) {
    lo = Math.min(lo, p);
    hi = Math.max(hi, p);
  }
  const span = hi - lo || 1;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${((i / (pts.length - 1)) * 64).toFixed(1)} ${(20 - ((p - lo) / span) * 18).toFixed(1)}`).join("");
  const up = pts.at(-1)! >= pts[0]!;
  return (
    <svg width="64" height="22" viewBox="0 0 64 22" aria-hidden="true" className={s.spark} data-tone={up ? "up" : "down"}>
      <path d={`${d}L64 22L0 22Z`} className={s.sparkFill} />
      <path d={d} className={s.sparkLine} />
    </svg>
  );
}

/** The row's leading tile: market logo, World mark over its asset, the event's category, or the page's icon. */
function Glyph({ h, logos }: { h: Hit; logos: Map<string, { l?: string; k?: string }> }) {
  if (h.kind === "market") return <MarketLogo symbol={h.symbol} uri={h.logo} color={h.color} size={32} />;
  if (h.kind === "world") {
    const a = h.asset ? logos.get(h.asset) : undefined;
    return (
      <span className={s.worldGlyph} aria-hidden="true">
        {h.asset ? <MarketLogo symbol={h.asset} uri={a?.l} color={a?.k} size={32} /> : <span className={s.tile} data-cat="rates"><Icon name="bank" size={17} /></span>}
        {/* eslint-disable-next-line @next/next/no-img-element -- the local World mark at badge size */}
        <img src="/brands/world.webp" alt="" width={16} height={16} className={s.worldBadge} />
      </span>
    );
  }
  if (h.kind === "event")
    return (
      <span className={s.tile} data-cat={h.cat} aria-hidden="true">
        <Icon name={CAT_ICON[h.cat] ?? "calendar"} size={17} />
      </span>
    );
  return (
    <span className={s.tile} aria-hidden="true">
      <Icon name={h.icon as IconName} size={17} />
    </span>
  );
}

function Meta({ h, now, sparks }: { h: Hit; now: number; sparks: Map<string, number[]> }) {
  if (h.kind === "market") {
    if (h.price == null) return <span className={s.metaNote}>No price yet</span>;
    return (
      <span className={s.meta}>
        <Spark pts={sparks.get(h.symbol)} />
        <span className={s.metaCol}>
          <span className="num">{fmtPrice(h.price)}</span>
          {h.change == null ? null : (
            <span className={`num ${s.chg}`} data-tone={h.change >= 0 ? "up" : "down"}>
              {fmtChange(h.change)}
            </span>
          )}
        </span>
      </span>
    );
  }
  if (h.kind === "event") {
    return (
      <span className={s.metaCol}>
        <span className="num">{countdown(h.at, now)}</span>
        <span className={s.impact} data-impact={h.impact}>
          {h.impact === "high" ? "High impact" : h.impact === "medium" ? "Medium" : "Low"}
        </span>
      </span>
    );
  }
  if (h.kind === "world") {
    if (!h.odds) return <span className={s.metaNote}>Odds when World answers</span>;
    return (
      <span className={s.metaCol}>
        <span className={`num ${s.odds}`}>{Math.round(h.odds.p * 100)}%</span>
        <span className={s.oddsLabel}>{h.odds.label}</span>
      </span>
    );
  }
  return (
    <span className={s.go} aria-hidden="true">
      <Icon name="arrow" size={15} />
    </span>
  );
}

/**
 * The header search: a field that opens a command palette over markets,
 * World's markets, events and pages. "/" or ⌘K opens it from anywhere (not
 * while typing); arrows move (and wrap), Home/End jump, Enter opens, ⌘/Ctrl
 * Enter opens in a new tab, Esc closes. Empty, it shows recent picks and
 * suggestions. A native <dialog>: focus is held inside and returns to the
 * field on close, and the shared dialog motion plays its exit. Phones get a
 * full-screen sheet. The index loads once, on first open or hover.
 */
export function Search() {
  const dlg = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [mounted, setMounted] = useState(false);
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState<SearchIndex | null>(null);
  const [failed, setFailed] = useState(false);
  const [sel, setSel] = useState(0);
  const [now, setNow] = useState(0);
  // The stored recent picks (this device), read on open; prices refresh from the index.
  const [recentRaw, setRecentRaw] = useState<string | null>(null);
  const recent = useMemo(() => parseRecent(recentRaw, idx), [recentRaw, idx]);
  const router = useRouter();
  const listId = useId();

  const warm = useCallback(() => {
    setFailed(false);
    loadIndex().then(setIdx, () => setFailed(true));
  }, []);

  const show = useCallback(() => {
    setNow(Date.now());
    setRecentRaw(readRecent());
    setMounted(true);
    setSel(0);
    warm();
    const d = dlg.current;
    if (d && !d.open) d.showModal();
    requestAnimationFrame(() => input.current?.focus());
  }, [warm]);

  // The dialog renders on first open; open it once it exists.
  useEffect(() => {
    const d = dlg.current;
    if (mounted && d && !d.open) {
      d.showModal();
      input.current?.focus();
    }
  }, [mounted]);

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

  // Countdowns stay true while the palette is open.
  useEffect(() => {
    if (!mounted) return;
    const t = setInterval(() => {
      if (dlg.current?.open) setNow(Date.now());
    }, 30_000);
    return () => clearInterval(t);
  }, [mounted]);

  const sections = useMemo(() => buildSections(idx, q, now, recent), [idx, q, now, recent]);
  const flat = useMemo(() => flatten(sections), [sections]);
  const marketSymbols = useMemo(() => [...new Set(flat.flatMap((h) => (h.kind === "market" ? [h.symbol] : [])))].sort(), [flat]);
  const sparks = useSparks(mounted ? marketSymbols : [], now);
  const logos = useMemo(() => new Map((idx?.markets ?? []).map((m) => [m.s, { l: m.l, k: m.k }])), [idx]);
  const cur = Math.min(sel, Math.max(0, flat.length - 1));

  // Keep the selected row in view as the keys move it.
  useEffect(() => {
    document.getElementById(`${listId}-${cur}`)?.scrollIntoView({ block: "nearest" });
  }, [cur, listId]);

  const close = () => dlg.current?.close();

  function go(h: Hit | undefined, newTab = false) {
    if (!h) return;
    const next = JSON.stringify(addRecent(recent, h));
    setRecentRaw(next);
    try {
      localStorage.setItem(RECENT_KEY, next);
    } catch {
      /* private mode */
    }
    if (newTab) {
      window.open(h.href, "_blank", "noopener");
      return;
    }
    close();
    router.push(h.href);
  }

  function clearRecent() {
    setRecentRaw(null);
    try {
      localStorage.removeItem(RECENT_KEY);
    } catch {
      /* private mode */
    }
    input.current?.focus();
  }

  // Each section's first row index in the flat list the keys walk.
  const starts = sections.map((_, k) => sections.slice(0, k).reduce((n, x) => n + x.hits.length, 0));
  return (
    <>
      <button type="button" className={s.field} onClick={show} onPointerEnter={warm} aria-label="Search markets and events" data-testid="search">
        <Icon name="search" size={16} />
        <span className={s.ph}>Search markets, events…</span>
        <kbd className={s.kbd}>/</kbd>
      </button>
      {mounted ? (
        <dialog
          ref={dlg}
          className={`dialog-in ${s.palette}`}
          aria-label="Search"
          onClose={() => {
            setQ("");
            setSel(0);
          }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <div className={s.inputRow}>
            <Icon name="search" size={18} />
            <input
              ref={input}
              value={q}
              placeholder="SOL, NVDA, CPI, Fed, World…"
              aria-label="Search markets, World markets, events and pages"
              aria-controls={listId}
              aria-activedescendant={flat[cur] ? `${listId}-${cur}` : undefined}
              aria-autocomplete="list"
              role="combobox"
              aria-expanded="true"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              onChange={(e) => {
                setQ(e.target.value);
                setSel(0);
              }}
              onKeyDown={(e) => {
                const next = moveSelection(e.key, cur, flat.length);
                if (next != null) {
                  e.preventDefault();
                  setSel(next);
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  go(flat[cur], e.metaKey || e.ctrlKey);
                }
              }}
            />
            {q ? (
              <button
                type="button"
                className={s.clear}
                onClick={() => {
                  setQ("");
                  input.current?.focus();
                }}
                aria-label="Clear search"
              >
                <Icon name="close" size={14} />
              </button>
            ) : null}
            <kbd className={`${s.kbd} ${s.escKey}`}>esc</kbd>
            <button type="button" className={s.cancel} onClick={close}>
              Cancel
            </button>
          </div>
          <div className={s.list} id={listId} role="listbox" aria-label="Results">
            {!idx && !failed ? (
              <div className={s.skeleton} aria-label="Loading markets and events" role="status">
                {[0, 1, 2, 3].map((k) => (
                  <span key={k} className={`shimmer ${s.skelRow}`} />
                ))}
              </div>
            ) : null}
            {failed ? (
              <div className={s.note} role="status">
                Search can&apos;t reach markets and events right now; pages below still work.{" "}
                <button type="button" className={s.linkBtn} onClick={warm}>
                  Try again
                </button>
              </div>
            ) : null}
            {sections.map((sec, si) => (
              <div key={sec.group} role="group" aria-labelledby={`${listId}-g-${sec.group}`} className={s.section} data-group={sec.group}>
                <div className={s.groupHead}>
                  <span id={`${listId}-g-${sec.group}`} className={s.group}>
                    {sec.group === "World" ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element -- the local World mark at text size */}
                        <img src="/brands/world.webp" alt="" width={14} height={14} className={s.groupMark} />
                        World markets
                      </>
                    ) : !q && sec.group === "Markets" && idx?.markets[0]?.p != null ? (
                      "Top markets"
                    ) : !q && sec.group === "Events" ? (
                      "Up next"
                    ) : (
                      sec.group
                    )}
                  </span>
                  {sec.group === "Recent" ? (
                    <button type="button" className={s.linkBtn} onClick={clearRecent} tabIndex={-1}>
                      Clear
                    </button>
                  ) : sec.more ? (
                    <span className={s.more}>+{sec.more} more</span>
                  ) : null}
                </div>
                {sec.hits.map((h, hi) => {
                  const n = starts[si]! + hi;
                  const on = n === cur;
                  return (
                    <div
                      key={`${sec.group}:${h.key}`}
                      id={`${listId}-${n}`}
                      role="option"
                      aria-selected={on}
                      className={s.hit}
                      data-kind={h.kind}
                      onMouseMove={() => n !== cur && setSel(n)}
                      onClick={(e) => go(h, e.metaKey || e.ctrlKey)}
                    >
                      <Glyph h={h} logos={logos} />
                      <span className={s.hitMain}>
                        <span className={s.title}>
                          <Marked text={h.title} q={q} />
                        </span>
                        <span className={s.sub}>
                          {h.kind === "event" ? (
                            <>
                              {CAT_LABEL[h.cat] ?? h.cat} · {fmtDay(h.at)}
                            </>
                          ) : h.kind === "world" ? (
                            <>World · {h.sub}</>
                          ) : (
                            <Marked text={h.sub} q={q} />
                          )}
                        </span>
                      </span>
                      <Meta h={h} now={now} sparks={sparks} />
                    </div>
                  );
                })}
              </div>
            ))}
            {idx && q.trim() && !flat.length ? (
              <div className={s.empty} role="status">
                <strong>Nothing matches “{q.trim()}”</strong>
                <span>Try a symbol (SOL, NVDA), a release (CPI, Fed) or World.</span>
              </div>
            ) : null}
          </div>
          <footer className={s.foot}>
            <span className={s.keys}>
              <kbd className={s.kbd}>↑</kbd>
              <kbd className={s.kbd}>↓</kbd>
              <span>to move</span>
              <kbd className={s.kbd}>↵</kbd>
              <span>to open</span>
              <kbd className={s.kbd}>esc</kbd>
              <span>to close</span>
            </span>
            <span className={s.footNote}>{idx?.world?.length ? "Prices from Phoenix · odds from World" : "Prices from Phoenix"}</span>
          </footer>
        </dialog>
      ) : null}
    </>
  );
}
