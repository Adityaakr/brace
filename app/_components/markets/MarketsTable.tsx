"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Countdown } from "../Countdown";
import { Icon } from "../Icon";
import { band, fmtLev, fmtMove, fmtPrice, fmtProb, fmtUsdCompact } from "../../_lib/format";
import { MarketLogo } from "./MarketLogo";
import { toggleWatch, useWatchlist } from "./watchlist";
import s from "./table.module.css";

/** One row, compact: what the table needs and nothing else. */
export interface TRow {
  s: string;
  n: string;
  c: "crypto" | "equities" | "commodities" | "fx" | "other";
  logo?: string;
  color?: string;
  lev: number;
  p: number | null;
  ch: number | null;
  vol: number;
  oi: number;
  /** Funding, 8h rate as a fraction; null without live stats. */
  f8: number | null;
  ev: { id: string; t: string; at: number } | null;
  /** Worst-side isolated liq odds through `ev` at 20x, or the market's max leverage when lower. */
  risk: number | null;
  safe: number | null;
}

type SortKey = "oi" | "vol" | "ch" | "p" | "f8" | "ev" | "risk" | "s";
const TABS = [
  { k: "all", label: "All" },
  { k: "watch", label: "Watchlist" },
  { k: "crypto", label: "Crypto" },
  { k: "equities", label: "Stocks" },
  { k: "fx", label: "FX" },
  { k: "commodities", label: "Commodities" },
  { k: "event", label: "Event this week" },
] as const;
type Tab = (typeof TABS)[number]["k"];

const COLS: { k: SortKey; label: string; r?: boolean; title?: string }[] = [
  { k: "s", label: "Market" },
  { k: "p", label: "Price", r: true },
  { k: "ch", label: "24h", r: true },
  { k: "vol", label: "Volume 24h", r: true },
  { k: "oi", label: "Open interest", r: true },
  { k: "f8", label: "Funding 8h", r: true, title: "Positive: longs pay shorts" },
  { k: "ev", label: "Next event" },
  { k: "risk", label: "Liq odds 20x", r: true, title: "Modeled isolated liq odds through the next event at 20x (or the market's max leverage if lower), worst side" },
];

const sparkCache = new Map<string, number[]>();

/** Batches sparkline reads for the rows on screen; each symbol is fetched once per visit. */
function useSparks(symbols: string[]): Map<string, number[]> {
  const [, bump] = useState(0);
  const key = symbols.join(",");
  useEffect(() => {
    const need = key.split(",").filter((x) => x && !sparkCache.has(x)).slice(0, 60);
    if (!need.length) return;
    const ac = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/v1/sparks?s=${need.join(",")}`, { signal: ac.signal })
        .then((r) => (r.ok ? r.json() : {}))
        .then((j: Record<string, number[]>) => {
          for (const x of need) sparkCache.set(x, j[x] ?? []);
          bump((n) => n + 1);
        })
        .catch(() => undefined);
    }, 120);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [key]);
  return sparkCache;
}

function MiniSpark({ pts }: { pts: number[] | undefined }) {
  if (!pts || pts.length < 2) return <span className={s.sparkEmpty} />;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of pts) {
    lo = Math.min(lo, p);
    hi = Math.max(hi, p);
  }
  const span = hi - lo || 1;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${((i / (pts.length - 1)) * 80).toFixed(1)} ${(22 - ((p - lo) / span) * 20).toFixed(1)}`).join("");
  return (
    <svg width="80" height="24" viewBox="0 0 80 24" aria-hidden="true" className={s.spark}>
      <path d={d} fill="none" stroke={pts.at(-1)! >= pts[0]! ? "var(--up)" : "var(--down)"} strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

function fmtFunding(f: number): string {
  const pct = f * 100;
  return `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(4)}%`;
}

/**
 * Every Phoenix perp in one sortable table: price, 24h change and
 * sparkline, volume, open interest, funding, the next event that moves it
 * and the modeled liq odds a 20x position carries through it. Star a row for
 * the watchlist; click a row for its trade terminal. Sorting, tabs and the
 * filter are local, so they cost no round trip.
 */
export function MarketsTable({ rows, now, initialTab = "all", initialSort = "oi" }: { rows: TRow[]; now: number; initialTab?: Tab; initialSort?: SortKey }) {
  const router = useRouter();
  const watch = useWatchlist();
  const [tab, setTab] = useState<Tab>(initialTab);
  // Only a tab the reader picked eases in: the first paint never waits on it.
  const [picked, setPicked] = useState(false);
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: initialSort, dir: initialSort === "s" || initialSort === "ev" ? 1 : -1 });
  const [q, setQ] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: rows.length, watch: 0, event: 0 };
    for (const r of rows) {
      c[r.c] = (c[r.c] ?? 0) + 1;
      if (r.ev && r.ev.at - now < 7 * 86_400_000 && r.ev.at > now - 3600_000) c.event!++;
    }
    c.watch = rows.filter((r) => watch.includes(r.s)).length;
    return c;
  }, [rows, now, watch]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const out = rows.filter((r) => {
      if (tab === "watch" && !watch.includes(r.s)) return false;
      if (tab === "event" && !(r.ev && r.ev.at - now < 7 * 86_400_000 && r.ev.at > now - 3600_000)) return false;
      if (tab !== "all" && tab !== "watch" && tab !== "event" && r.c !== tab) return false;
      return !needle || r.s.toLowerCase().includes(needle) || r.n.toLowerCase().includes(needle);
    });
    const val = (r: TRow): number | string => {
      switch (sort.k) {
        case "s":
          return r.s;
        case "ch":
          return r.ch ?? -Infinity;
        case "p":
          return r.p ?? -Infinity;
        case "f8":
          return r.f8 ?? -Infinity;
        case "ev":
          return r.ev?.at ?? Infinity;
        case "risk":
          return r.risk ?? -Infinity;
        default:
          return r[sort.k];
      }
    };
    return out.sort((a, b) => {
      const x = val(a);
      const y = val(b);
      const c = typeof x === "string" ? x.localeCompare(y as string) : (x as number) - (y as number);
      return c * sort.dir || b.oi - a.oi;
    });
  }, [rows, tab, q, sort, watch, now]);

  const sp = useSparks(shown.slice(0, 40).map((r) => r.s));

  function sortBy(k: SortKey) {
    setSort((cur) => (cur.k === k ? { k, dir: cur.dir === 1 ? -1 : 1 } : { k, dir: k === "s" || k === "ev" ? 1 : -1 }));
  }

  return (
    <div className="box">
      <div className={s.toolbar}>
        <div className="pills" role="toolbar" aria-label="Filter markets">
          {TABS.map((t) => (
            <button key={t.k} type="button" aria-pressed={tab === t.k} onClick={() => {
                setTab(t.k);
                setPicked(true);
              }}>
              {t.k === "watch" ? <span aria-hidden="true">★</span> : null}
              {t.label} <span className="n">{counts[t.k] ?? 0}</span>
            </button>
          ))}
        </div>
        <label className={s.filter}>
          <Icon name="search" size={15} />
          <span className="sr-only">Filter markets</span>
          <input ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by symbol or name" autoComplete="off" spellCheck={false} />
        </label>
      </div>
      <div className="tbl-wrap">
        <table className={`tbl ${s.table}`} id="markets-table">
          <caption className="sr-only">Every Phoenix perp</caption>
          <thead>
            <tr>
              <th className={s.starCol}>
                <span className="sr-only">Watch</span>
              </th>
              {COLS.map((c) => (
                <th key={c.k} className={c.r ? "r" : undefined} aria-sort={sort.k === c.k ? (sort.dir === 1 ? "ascending" : "descending") : undefined} title={c.title}>
                  <button type="button" onClick={() => sortBy(c.k)}>
                    {c.label}
                    {sort.k === c.k ? <span aria-hidden="true">{sort.dir === 1 ? "↑" : "↓"}</span> : null}
                  </button>
                </th>
              ))}
              <th className={s.sparkCol}>24h chart</th>
              <th className="r">
                <span className="sr-only">Trade</span>
              </th>
            </tr>
          </thead>
          {/* Keyed on the tab: a tab switch eases the new rows in (app/motion.css, .swap). */}
          <tbody key={tab} className={picked ? "swap" : undefined}>
            {shown.map((r) => {
              const starred = watch.includes(r.s);
              return (
                <tr key={r.s} className="tbl-link" data-q={`${r.s} ${r.n}`.toLowerCase()} onClick={(e) => !(e.target as HTMLElement).closest("a,button") && router.push(`/trade/${encodeURIComponent(r.s)}`)}>
                  <td className={s.starCol}>
                    <button type="button" className={s.star} aria-pressed={starred} aria-label={starred ? `Remove ${r.s} from watchlist` : `Add ${r.s} to watchlist`} onClick={() => toggleWatch(r.s)}>
                      {starred ? "★" : "☆"}
                    </button>
                  </td>
                  <td>
                    <Link href={`/trade/${encodeURIComponent(r.s)}`} className="sym" prefetch={false}>
                      <MarketLogo symbol={r.s} uri={r.logo} color={r.color} size={24} />
                      <span className={s.symText}>
                        <strong>{r.s}</strong>
                        <span>{r.n}</span>
                      </span>
                      <span className={s.lev}>{fmtLev(r.lev)}</span>
                    </Link>
                  </td>
                  <td className="r num">{r.p !== null ? fmtPrice(r.p) : "—"}</td>
                  <td className={`r num ${r.ch === null ? "" : r.ch >= 0 ? "up" : "down"}`}>{r.ch !== null ? fmtMove(r.ch) : "—"}</td>
                  <td className="r num">{fmtUsdCompact(r.vol)}</td>
                  <td className="r num">{fmtUsdCompact(r.oi)}</td>
                  <td className={`r num ${r.f8 === null ? "" : r.f8 >= 0 ? "" : "down"}`}>{r.f8 !== null ? fmtFunding(r.f8) : "—"}</td>
                  <td className={s.evCell}>
                    {r.ev ? (
                      <Link href={`/e/${encodeURIComponent(r.ev.id)}`} prefetch={false} className={s.ev}>
                        <span>{r.ev.t}</span>
                        <Countdown to={new Date(r.ev.at).toISOString()} serverNow={now} className="num tiny faint" />
                      </Link>
                    ) : (
                      <span className="faint">—</span>
                    )}
                  </td>
                  <td className="r num" data-band-text={r.risk !== null ? band(r.risk) : undefined} title={r.safe ? `Under 1% liq odds through it up to ${fmtLev(r.safe)}` : undefined}>
                    {r.risk !== null ? fmtProb(r.risk) : "—"}
                  </td>
                  <td className={s.sparkCol}>
                    <MiniSpark pts={sp.get(r.s)} />
                  </td>
                  <td className="r">
                    <Link href={`/trade/${encodeURIComponent(r.s)}`} className={`btn btn-sm ${s.tradeBtn}`} prefetch={false}>
                      Trade
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!shown.length ? (
          <div className="empty">
            <strong>{tab === "watch" ? "Your watchlist is empty." : "No market matches."}</strong>
            <p>{tab === "watch" ? "Star any market with ☆ and it stays here, on this device." : "Try a symbol like SOL, NVDA or GOLD."}</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
