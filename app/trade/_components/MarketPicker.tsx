"use client";

import { useRouter } from "next/navigation";
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { compactUsd, px, priceDecimals, signedPct } from "@/lib/terminal/format";
import type { AssetClass } from "@/lib/types";
import type { PickerRow } from "../_lib/data";
import { MarketLogo } from "../../_components/markets/MarketLogo";
import { useTerminal } from "./context";
import h from "./header.module.css";

const CLASSES: { key: AssetClass | "all"; label: string }[] = [
  { key: "all", label: "All" },
  { key: "crypto", label: "Crypto" },
  { key: "equities", label: "Stocks" },
  { key: "commodities", label: "Commodities" },
  { key: "fx", label: "FX" },
];

/** Phones and small tablets get the picker as a bottom sheet (see header.module.css). */
const SHEET = "(max-width: 899px)";

/**
 * Market selector: search by symbol or name, filter by class, sorted by 24h volume; keyboard first.
 * On desktop it drops under the market name and sizes itself to the room below; under 900px it is
 * a bottom sheet that locks the page behind it, so a swipe scrolls the list and never the page.
 */
export function MarketPicker() {
  const { symbol, specs, data } = useTerminal();
  const loaded = usePickerRows();
  // Until the full list arrives, every symbol on the page's specs is pickable (no names or prices yet).
  const picker = useMemo<PickerRow[]>(
    () =>
      loaded.length
        ? loaded
        : [...specs.values()].map((m) => ({
            symbol: m.symbol,
            name: m.symbol,
            assetClass: data.classes[m.symbol] ?? "crypto",
            mark: null,
            change24h: null,
            volume24hUsd: m.symbol === symbol ? 1 : 0,
            oiUsd: 0,
            maxLeverage: m.maxLeverage,
            next: null,
          })),
    [loaded, specs, data.classes, symbol],
  );
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [cls, setCls] = useState<AssetClass | "all">("all");
  const [active, setActive] = useState(0);
  const dq = useDeferredValue(q);
  const wrap = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const titleId = useId();

  const matches = useMemo(() => rank(picker, dq, "all"), [picker, dq]);
  const rows = useMemo(() => (cls === "all" ? matches : matches.filter((r) => r.assetClass === cls)), [matches, cls]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: matches.length };
    for (const r of matches) c[r.assetClass] = (c[r.assetClass] ?? 0) + 1;
    return c;
  }, [matches]);

  useEffect(() => {
    if (!open) return;
    void loadPicker();
    const sheet = window.matchMedia(SHEET).matches;
    const root = document.documentElement;
    const prevOverflow = root.style.overflow;
    if (sheet) {
      // The page behind a sheet must not scroll: a swipe belongs to the list.
      root.style.overflow = "hidden";
    } else if (pop.current && wrap.current) {
      // Fit the dropdown to the room under the market name (clear of the fixed status bar);
      // scroll the page up a little if that room is short.
      const below = window.innerHeight - wrap.current.getBoundingClientRect().bottom - 56;
      const want = Math.min(560, window.innerHeight - 120);
      if (below < want) window.scrollBy({ top: want - below, behavior: "smooth" });
      pop.current.style.setProperty("--pick-max", `${Math.max(want, 280)}px`);
    }
    // A coarse pointer would raise the keyboard over half the list: focus the search only on desktop.
    if (!window.matchMedia("(pointer: coarse)").matches) input.current?.focus({ preventScroll: true });
    else pop.current?.focus({ preventScroll: true });
    const onDoc = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDoc);
    return () => {
      document.removeEventListener("pointerdown", onDoc);
      if (sheet) root.style.overflow = prevOverflow;
    };
  }, [open]);

  // Keyboard moves keep the active row in view.
  useEffect(() => {
    if (!open) return;
    const el = list.current?.children[active] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const close = () => {
    setOpen(false);
    setQ("");
  };

  const go = (sym: string) => {
    close();
    if (sym !== symbol) router.push(`/trade/${sym}`);
  };

  const pickClass = (k: AssetClass | "all") => {
    setCls(k);
    setActive(0);
    list.current?.scrollTo({ top: 0 });
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(rows.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter" && e.target === input.current) {
      e.preventDefault();
      // The deferred filter can be a keystroke behind: then resolve against what was typed.
      const hit = q === dq ? rows[Math.min(active, rows.length - 1)] : rank(picker, q, cls)[0];
      if (hit) go(hit.symbol);
    }
  };

  return (
    <div className={h.pickWrap} ref={wrap}>
      <button
        type="button"
        className={h.pickBtn}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        onPointerEnter={() => void loadPicker()}
        onFocus={() => void loadPicker()}
        title="Switch market"
      >
        {symbol}-PERP
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      {open ? (
        <>
          <div className={h.scrim} onClick={close} aria-hidden="true" />
          <div className={h.pop} ref={pop} role="dialog" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKey}>
            <div className={h.popTop}>
              <span className={h.grab} aria-hidden="true" />
              <div className={h.popTitle}>
                <b id={titleId}>Switch market</b>
                <span>Phoenix perps · by 24h volume</span>
              </div>
              <button type="button" className={h.popX} onClick={close} aria-label="Close market list">
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </button>
            </div>
            <label className={h.searchBox}>
              <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
                <path d="M20 20l-3.5-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <input
                ref={input}
                className={h.search}
                type="search"
                enterKeyHint="go"
                autoComplete="off"
                spellCheck={false}
                placeholder={`Search ${picker.length} markets`}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setActive(0);
                }}
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-activedescendant={rows[active] ? `${listId}-${rows[active].symbol}` : undefined}
                aria-label="Search markets"
              />
            </label>
            <div className={h.classes} role="group" aria-label="Market class">
              {CLASSES.map((c) => (
                <button key={c.key} type="button" aria-pressed={cls === c.key} onClick={() => pickClass(c.key)}>
                  {c.label}
                  <span className={h.count}>{counts[c.key] ?? 0}</span>
                </button>
              ))}
            </div>
            <div className={h.head} aria-hidden="true">
              <span>Market</span>
              <span className={h.r}>Price</span>
              <span className={h.r}>24h</span>
              <span className={h.r}>Volume</span>
              <span>Next release</span>
            </div>
            <div className={h.list} role="listbox" id={listId} aria-label="Markets" ref={list}>
              {rows.map((r, i) => (
                <button
                  key={r.symbol}
                  id={`${listId}-${r.symbol}`}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  aria-current={r.symbol === symbol ? "true" : undefined}
                  className={h.row}
                  onPointerMove={(e) => {
                    if (e.pointerType === "mouse" && i !== active) setActive(i);
                  }}
                  onClick={() => go(r.symbol)}
                >
                  <span className={h.rowSym}>
                    <MarketLogo symbol={r.symbol} uri={r.logoUri} color={r.color} size={24} />
                    <span className={h.rowId}>
                      <b>
                        {r.symbol}
                        <em>{r.maxLeverage}x</em>
                      </b>
                      <span>
                        {r.name}
                        {r.next ? <span className={h.rowNext}> · {r.next.short}</span> : null}
                      </span>
                    </span>
                  </span>
                  <span className={h.r}>{px(r.mark, priceDecimals(r.mark))}</span>
                  <span className={`${h.r} ${h.chg} ${r.change24h === null ? "" : r.change24h >= 0 ? h.up : h.down}`}>
                    {signedPct(r.change24h)}
                  </span>
                  <span className={`${h.r} ${h.vol}`}>{compactUsd(r.volume24hUsd)}</span>
                  <span className={h.next}>{r.next ? r.next.short : <span className={h.dim}>none soon</span>}</span>
                </button>
              ))}
              {!rows.length ? (
                <p className={h.empty}>
                  No market matches “{q}”{cls !== "all" ? " in this class" : ""}.
                  {cls !== "all" && counts.all ? (
                    <button type="button" onClick={() => pickClass("all")}>
                      Search all classes
                    </button>
                  ) : null}
                </p>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

/*
 * The market list loads on first hover, focus or open, from the same
 * CDN-cached /api/v1/markets the Markets page uses (~21 KB gzip), so the
 * terminal's first paint does not carry 115 rows nobody may open.
 */
let rows: PickerRow[] = [];
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

interface ApiMarket {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  logoUri?: string | null;
  displayColor?: string | null;
  maxLeverage: number;
  stats?: { markPrice?: number; change24h?: number; volume24hUsd?: number; openInterestUsd?: number } | null;
  nextEvent?: { title: string; releaseAt: string } | null;
}

function loadPicker(): Promise<void> {
  if (loading) return loading;
  loading = fetch("/api/v1/markets")
    .then((r) => (r.ok ? (r.json() as Promise<{ markets: ApiMarket[] }>) : Promise.reject(new Error(String(r.status)))))
    .then((j) => {
      rows = j.markets.map((m) => ({
        symbol: m.symbol,
        name: m.name,
        assetClass: m.assetClass,
        logoUri: m.logoUri ?? undefined,
        color: m.displayColor ?? undefined,
        mark: m.stats?.markPrice ?? null,
        change24h: m.stats?.change24h ?? null,
        volume24hUsd: m.stats?.volume24hUsd ?? 0,
        oiUsd: m.stats?.openInterestUsd ?? 0,
        maxLeverage: m.maxLeverage,
        next: m.nextEvent ? { short: m.nextEvent.title, at: Date.parse(m.nextEvent.releaseAt) } : null,
      }));
      for (const l of listeners) l();
    })
    .catch(() => {
      loading = null;
    });
  return loading;
}

/** Exact symbol first, then prefix, then by 24h volume. */
function rank(all: PickerRow[], query: string, cls: AssetClass | "all"): PickerRow[] {
  const needle = query.trim().toLowerCase();
  return all
    .filter((r) => (cls === "all" || r.assetClass === cls) && (!needle || r.symbol.toLowerCase().includes(needle) || r.name.toLowerCase().includes(needle)))
    .sort((a, b) => {
      if (needle) {
        const ae = a.symbol.toLowerCase() === needle ? 0 : a.symbol.toLowerCase().startsWith(needle) ? 1 : 2;
        const be = b.symbol.toLowerCase() === needle ? 0 : b.symbol.toLowerCase().startsWith(needle) ? 1 : 2;
        if (ae !== be) return ae - be;
      }
      return b.volume24hUsd - a.volume24hUsd;
    });
}

const EMPTY: PickerRow[] = [];
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const snapshot = () => rows;
const serverSnapshot = () => EMPTY;
function usePickerRows(): PickerRow[] {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}
