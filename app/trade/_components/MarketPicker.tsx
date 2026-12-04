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

/** Market selector: search by symbol or name, filter by class, sorted by 24h volume; keyboard first. */
export function MarketPicker() {
  const { symbol } = useTerminal();
  const picker = usePickerRows();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [cls, setCls] = useState<AssetClass | "all">("all");
  const [active, setActive] = useState(0);
  const dq = useDeferredValue(q);
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  const rows = useMemo(() => {
    const needle = dq.trim().toLowerCase();
    return picker
      .filter((r) => (cls === "all" || r.assetClass === cls) && (!needle || r.symbol.toLowerCase().includes(needle) || r.name.toLowerCase().includes(needle)))
      .sort((a, b) => {
        if (needle) {
          const ae = a.symbol.toLowerCase() === needle ? 0 : a.symbol.toLowerCase().startsWith(needle) ? 1 : 2;
          const be = b.symbol.toLowerCase() === needle ? 0 : b.symbol.toLowerCase().startsWith(needle) ? 1 : 2;
          if (ae !== be) return ae - be;
        }
        return b.volume24hUsd - a.volume24hUsd;
      });
  }, [picker, dq, cls]);

  useEffect(() => {
    if (!open) return;
    loadPicker();
    input.current?.focus();
    const onDoc = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const go = (sym: string) => {
    setOpen(false);
    setQ("");
    if (sym !== symbol) router.push(`/trade/${sym}`);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") setOpen(false);
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(rows.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter" && rows[active]) go(rows[active].symbol);
  };

  return (
    <div className={h.pickWrap} ref={wrap}>
      <button
        type="button"
        className={h.pickBtn}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((o) => !o)}
        onPointerEnter={loadPicker}
        onFocus={loadPicker}
        title="Switch market"
      >
        {symbol}-PERP
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      {open ? (
        <div className={h.pop} onKeyDown={onKey}>
          <input
            ref={input}
            className={h.search}
            placeholder={picker.length ? `Search ${picker.length} markets` : "Loading markets…"}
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
          <div className={h.classes}>
            {CLASSES.map((c) => (
              <button
                key={c.key}
                type="button"
                aria-pressed={cls === c.key}
                onClick={() => {
                  setCls(c.key);
                  setActive(0);
                }}
              >
                {c.label}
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
          <div className={h.list} role="listbox" id={listId} aria-label="Markets">
            {rows.map((r, i) => (
              <button
                key={r.symbol}
                id={`${listId}-${r.symbol}`}
                type="button"
                role="option"
                aria-selected={i === active}
                className={h.row}
                onMouseEnter={() => setActive(i)}
                onClick={() => go(r.symbol)}
              >
                <span className={h.rowSym}>
                  <MarketLogo symbol={r.symbol} uri={r.logoUri} color={r.color} size={20} />
                  <b>{r.symbol}</b>
                  <span>
                    {r.maxLeverage}x · {r.name}
                  </span>
                </span>
                <span className={h.r}>{px(r.mark, priceDecimals(r.mark))}</span>
                <span className={`${h.r} ${r.change24h === null ? "" : r.change24h >= 0 ? h.up : h.down}`}>{signedPct(r.change24h)}</span>
                <span className={h.r}>{compactUsd(r.volume24hUsd)}</span>
                <span className={h.next}>{r.next ? r.next.short : <span className={h.dim}>none soon</span>}</span>
              </button>
            ))}
            {!rows.length ? <p className={h.dim} style={{ padding: 16 }}>No market matches “{q}”.</p> : null}
          </div>
        </div>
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

function loadPicker() {
  if (loading) return;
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
