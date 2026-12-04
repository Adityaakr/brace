import type { IconName } from "../Icon";

/**
 * The product's sections. Five, the way trading apps do it (Robinhood,
 * Coinbase, Hyperliquid keep 4–6 top-level destinations): the same five sit
 * in the header pill on desktop and in the phone tab bar, so there is no
 * "More" drawer to hunt through. Pages that used to be their own sections
 * now live inside one as a sub-tab (see SECTION_TABS); Alerts is a bell in
 * the header, where every exchange puts notifications.
 */
export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  hint: string;
  match: (path: string) => boolean;
}

export const NAV: NavItem[] = [
  { href: "/trade/SOL", label: "Trade", icon: "bolt", hint: "Chart, order book and order ticket for every Phoenix perp", match: (p) => p.startsWith("/trade") },
  {
    href: "/markets",
    label: "Markets",
    icon: "markets",
    hint: "Every Phoenix perp: price, volume, open interest, funding and the next event that moves it",
    match: (p) => p.startsWith("/markets") || p === "/board",
  },
  { href: "/events", label: "Events", icon: "calendar", hint: "Every scheduled event that moves a perp, with crowd odds and the typical move", match: (p) => p === "/events" || p.startsWith("/e/") },
  { href: "/portfolio", label: "Portfolio", icon: "wallet", hint: "Equity, positions, orders, history and your liq odds through every upcoming event", match: (p) => p === "/portfolio" || p.startsWith("/w/") },
  {
    href: "/receipts",
    label: "Proof",
    icon: "target",
    hint: "What Brace quoted before each print, and what happened",
    match: (p) => p === "/receipts" || p.startsWith("/r/") || p === "/calibration",
  },
];

/** Phone tab bar: home first, then the sections a trader opens most. */
export const TABS: NavItem[] = [
  { href: "/app", label: "Home", icon: "today", hint: "Home", match: (p) => p === "/app" },
  NAV[1]!,
  NAV[0]!,
  NAV[2]!,
  NAV[3]!,
];

/**
 * The category bar under the header. Asset classes filter the markets list;
 * event categories filter the calendar. One row, the way Polymarket and
 * Kalshi put their topics under the search.
 */
export interface Category {
  key: string;
  label: string;
  href: string;
}
export const CATEGORIES: Category[] = [
  { key: "crypto", label: "Crypto", href: "/markets?class=crypto" },
  { key: "equities", label: "Stocks", href: "/markets?class=equities" },
  { key: "fx", label: "FX", href: "/markets?class=fx" },
  { key: "commodities", label: "Commodities", href: "/markets?class=commodities" },
  { key: "macro", label: "Macro", href: "/events?cat=macro" },
  { key: "rates", label: "Rates", href: "/events?cat=rates" },
  { key: "earnings", label: "Earnings", href: "/events?cat=earnings" },
  { key: "crypto-events", label: "Crypto events", href: "/events?cat=crypto" },
  { key: "sports", label: "Sports", href: "/events?cat=sports" },
];

/** Sub-tabs inside a section: one row of pills under the page title. */
export const SECTION_TABS = {
  markets: [
    { href: "/markets", label: "Perps", match: (p: string) => p === "/markets" || /^\/markets\/(?!predictions)/.test(p) },
    { href: "/board", label: "Liquidation board", match: (p: string) => p === "/board" },
    { href: "/markets/predictions", label: "Prediction odds", match: (p: string) => p === "/markets/predictions", kalshi: true },
  ],
  proof: [
    { href: "/receipts", label: "Receipts", match: (p: string) => p === "/receipts" || p.startsWith("/r/") },
    { href: "/calibration", label: "Accuracy", match: (p: string) => p === "/calibration" },
  ],
} as const;

/** The book last opened on this device (the signed-in wallet, or a wallet viewed read-only). */
export const LAST_BOOK_KEY = "brace.book.last";
/** The same address as a cookie, so server-rendered pages (home, markets, events, portfolio) can show *your* exposure. */
export const BOOK_COOKIE = "brace_book";
