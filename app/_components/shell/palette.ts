/**
 * The search palette's logic, kept pure so it is unit-tested (palette.test.ts):
 * ranking, grouping into sections, match highlighting, keyboard moves and
 * the recent list. Search.tsx renders what this returns.
 */

export interface IndexMarket {
  s: string;
  n: string;
  c: string;
  p: number | null;
  ch: number | null;
  /** Logo URL (Phoenix CDN). */
  l?: string;
  /** Display colour. */
  k?: string;
}
export interface IndexEvent {
  id: string;
  h: string;
  t: string;
  at: number;
  cat: string;
  imp: string;
}
export interface IndexWorld {
  id: string;
  kind: "updown" | "event";
  t: string;
  h: string;
  a: string | null;
  o: { label: string; p: number } | null;
  at: number | null;
}
export interface SearchIndex {
  asOf?: number;
  markets: IndexMarket[];
  events: IndexEvent[];
  world?: IndexWorld[];
}

export type Group = "Recent" | "Markets" | "World" | "Events" | "Pages";
export const GROUP_ORDER: Group[] = ["Recent", "Markets", "World", "Events", "Pages"];

interface HitBase {
  key: string;
  href: string;
  title: string;
  sub: string;
  group: Group;
}
export type Hit =
  | (HitBase & { kind: "market"; symbol: string; logo?: string; color?: string; price: number | null; change: number | null })
  | (HitBase & { kind: "event"; at: number; cat: string; impact: string })
  | (HitBase & { kind: "world"; asset: string | null; odds: { label: string; p: number } | null; at: number | null })
  | (HitBase & { kind: "page"; icon: string });

export interface Section {
  group: Group;
  hits: Hit[];
  /** Matches in the index beyond the ones shown. */
  more: number;
}

export const PAGES: Hit[] = [
  { kind: "page", icon: "wallet", key: "p:portfolio", href: "/portfolio", title: "Portfolio", sub: "Equity, positions, orders, event risk", group: "Pages" },
  { kind: "page", icon: "calendar", key: "p:events", href: "/events", title: "Event calendar", sub: "Every event that moves a perp", group: "Pages" },
  { kind: "page", icon: "markets", key: "p:markets", href: "/markets", title: "All markets", sub: "Every Phoenix perp", group: "Pages" },
  { kind: "page", icon: "odds", key: "p:predictions", href: "/predictions", title: "World and odds", sub: "World markets and the crowd's odds", group: "Pages" },
  { kind: "page", icon: "risk", key: "p:hedge", href: "/hedge", title: "Hedge", sub: "Cut, shield or hedge a position", group: "Pages" },
  { kind: "page", icon: "board", key: "p:board", href: "/board", title: "Liquidation board", sub: "Open interest one print from liquidation", group: "Pages" },
  { kind: "page", icon: "receipt", key: "p:receipts", href: "/receipts", title: "Receipts", sub: "What Brace quoted, and what happened", group: "Pages" },
  { kind: "page", icon: "bell", key: "p:alerts", href: "/alerts", title: "Alerts", sub: "A heads-up before the print", group: "Pages" },
];

const CLASS_LABEL: Record<string, string> = { crypto: "Crypto", equities: "Stock", fx: "FX", commodities: "Commodity", indices: "Index" };

/** 0 exact symbol, 1 symbol prefix, 2 name prefix or word start, 3 contained, null no match. */
export function score(q: string, ...fields: string[]): number | null {
  let best: number | null = null;
  for (const [i, raw] of fields.entries()) {
    const f = raw.toLowerCase();
    const s = f === q && i === 0 ? 0 : f.startsWith(q) ? (i === 0 ? 1 : 2) : f.includes(` ${q}`) || f.includes(`-${q}`) ? 2 : f.includes(q) ? 3 : null;
    if (s != null && (best == null || s < best)) best = s;
  }
  return best;
}

function rank<T>(items: T[], q: string, fields: (x: T) => string[]): T[] {
  return items
    .map((x, i) => ({ x, i, s: score(q, ...fields(x)) }))
    .filter((r) => r.s != null)
    .sort((a, b) => a.s! - b.s! || a.i - b.i)
    .map((r) => r.x);
}

export function marketHit(m: IndexMarket, group: Group = "Markets"): Hit {
  return {
    kind: "market",
    key: `m:${m.s}`,
    href: `/trade/${encodeURIComponent(m.s)}`,
    title: m.s,
    sub: `${m.n}${CLASS_LABEL[m.c] ? ` · ${CLASS_LABEL[m.c]} perp` : ""}`,
    group,
    symbol: m.s,
    logo: m.l,
    color: m.k,
    price: m.p,
    change: m.ch,
  };
}
function eventHit(e: IndexEvent, group: Group = "Events"): Hit {
  return { kind: "event", key: `e:${e.id}`, href: e.h, title: e.t, sub: "", group, at: e.at, cat: e.cat, impact: e.imp };
}
function worldHit(w: IndexWorld, group: Group = "World"): Hit {
  return {
    kind: "world",
    key: `w:${w.id}`,
    href: w.h,
    title: w.t,
    sub: w.kind === "updown" ? "5 min, 15 min and 1 hour rounds" : `Rate brackets${w.at ? ` · ${new Date(w.at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}` : ""}`,
    group,
    asset: w.a,
    odds: w.o,
    at: w.at,
  };
}

/**
 * The palette's sections for a query. Empty query: recent picks, then
 * suggestions (the most traded markets, World's markets, the next events,
 * the pages). A query: every group ranked by match quality, each capped.
 */
export function buildSections(idx: SearchIndex | null, query: string, now: number, recent: Hit[] = []): Section[] {
  const q = query.trim().toLowerCase();
  const out: Section[] = [];
  const push = (group: Group, all: Hit[], cap: number) => {
    if (all.length) out.push({ group, hits: all.slice(0, cap), more: Math.max(0, all.length - cap) });
  };
  if (!q && recent.length) push("Recent", recent.map((h) => ({ ...h, group: "Recent" as const })), 5);
  if (idx) {
    const markets = q ? rank(idx.markets, q, (m) => [m.s, m.n, CLASS_LABEL[m.c] ?? m.c]) : idx.markets;
    push("Markets", markets.map((m) => marketHit(m)), q ? 6 : 5);
    const world = q ? rank(idx.world ?? [], q, (w) => [w.a ?? "", w.t, "world", w.kind === "updown" ? "up or down" : "fed rates"]) : (idx.world ?? []);
    push("World", world.map((w) => worldHit(w)), q ? 8 : 4);
    const upcoming = idx.events.filter((e) => e.at > now - 3600_000);
    const events = q ? rank(upcoming, q, (e) => [e.t, e.cat]) : upcoming;
    push("Events", events.map((e) => eventHit(e)), q ? 6 : 4);
  }
  push("Pages", q ? rank(PAGES, q, (p) => [p.title, p.sub]) : PAGES.slice(0, 4), q ? 4 : 4);
  return out;
}

/** The sections flattened in display order: what the arrow keys walk. */
export const flatten = (sections: Section[]): Hit[] => sections.flatMap((s) => s.hits);

/** The next selection for a key: arrows wrap, Home/End jump, PageUp/PageDown step five. Null for any other key. */
export function moveSelection(key: string, sel: number, count: number): number | null {
  if (!count) return null;
  switch (key) {
    case "ArrowDown":
      return (sel + 1) % count;
    case "ArrowUp":
      return (sel - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    case "PageDown":
      return Math.min(count - 1, sel + 5);
    case "PageUp":
      return Math.max(0, sel - 5);
    default:
      return null;
  }
}

/** Splits text around the first match of the query, for <mark>. */
export function highlight(text: string, query: string): { text: string; hit: boolean }[] {
  const q = query.trim();
  if (!q) return [{ text, hit: false }];
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return [{ text, hit: false }];
  return [
    { text: text.slice(0, i), hit: false },
    { text: text.slice(i, i + q.length), hit: true },
    { text: text.slice(i + q.length), hit: false },
  ].filter((p) => p.text);
}

/** "in 2d 4h", "in 3h 12m", "in 8m", "now", "1h ago". */
export function countdown(at: number, now: number): string {
  const d = at - now;
  const a = Math.abs(d);
  const m = Math.floor(a / 60_000);
  const h = Math.floor(m / 60);
  const days = Math.floor(h / 24);
  const s = days ? `${days}d ${h % 24}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
  if (a < 60_000) return "now";
  return d > 0 ? `in ${s}` : `${s} ago`;
}

export const fmtPrice = (p: number) => (p >= 1000 ? p.toLocaleString("en-US", { maximumFractionDigits: 0 }) : p >= 1 ? p.toFixed(2) : p.toPrecision(3));
export const fmtChange = (c: number) => `${c >= 0 ? "+" : "−"}${Math.abs(c * 100).toFixed(2)}%`;
export const fmtDay = (t: number) => new Date(t).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/* ---------- Recent picks (this device) ---------- */

export const RECENT_KEY = "brace:search:recent";
const RECENT_MAX = 5;

/** Puts a pick first, drops its older copy, keeps five. */
export function addRecent(list: Hit[], h: Hit): Hit[] {
  const { group: _g, ...rest } = h;
  void _g;
  return [{ ...rest, group: "Recent" } as Hit, ...list.filter((x) => x.key !== h.key)].slice(0, RECENT_MAX);
}

/** Parses the stored list; anything malformed reads as empty. Prices are refreshed from the index when it loads. */
export function parseRecent(raw: string | null, idx: SearchIndex | null): Hit[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    return list
      .filter((h): h is Hit => !!h && typeof h === "object" && typeof (h as Hit).key === "string" && typeof (h as Hit).href === "string" && typeof (h as Hit).title === "string" && typeof (h as Hit).kind === "string")
      .map((h) => {
        if (!idx) return h;
        if (h.kind === "market") {
          const m = idx.markets.find((x) => x.s === h.symbol);
          return m ? marketHit(m, "Recent") : h;
        }
        if (h.kind === "world") {
          const w = idx.world?.find((x) => `w:${x.id}` === h.key);
          return w ? worldHit(w, "Recent") : h;
        }
        return h;
      })
      .slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}
