import type { IconName } from "../Icon";

/**
 * The product's sections, in the order a trader moves through them: home,
 * the terminal, the markets, the event calendar, the prediction markets
 * that price those events, the portfolio, hedging it and the proof. All eight sit in the
 * header on every app page (a scrolling row under the bar on phones and
 * tablets), the current one highlighted, so no page is a dead end. Pages
 * that used to be their own sections live inside one as a sub-tab (see
 * SECTION_TABS); Alerts is a bell in the header, where every exchange puts
 * notifications.
 */
export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  hint: string;
  match: (path: string) => boolean;
}

export const NAV: NavItem[] = [
  { href: "/app", label: "Home", icon: "today", hint: "The next event, what the crowd expects, and the markets it moves", match: (p) => p === "/app" },
  { href: "/trade/SOL", label: "Trade", icon: "bolt", hint: "Trade on Phoenix with every event on the chart and your liq odds through it", match: (p) => p.startsWith("/trade") },
  {
    href: "/markets",
    label: "Markets",
    icon: "markets",
    hint: "Every Phoenix perp: price, volume, open interest, funding and the next event that moves it",
    match: (p) => p === "/markets" || /^\/markets\/(?!predictions)/.test(p) || p === "/board",
  },
  { href: "/events", label: "Events", icon: "calendar", hint: "Every scheduled event that moves a perp, with crowd odds and the typical move", match: (p) => p === "/events" || p.startsWith("/e/") },
  {
    href: "/predictions",
    label: "Predictions",
    icon: "odds",
    hint: "World's event markets and what Jupiter, Polymarket and Hyperliquid price for each event, next to the perps it moves",
    match: (p) => p === "/predictions",
  },
  { href: "/portfolio", label: "Portfolio", icon: "wallet", hint: "Equity, positions, orders, history and your liq odds through every upcoming event", match: (p) => p === "/portfolio" || p.startsWith("/w/") },
  {
    href: "/hedge",
    label: "Hedge",
    icon: "risk",
    hint: "Hedge a position on World or neutralize it before a release: priced on your own position, with the payoff in every scenario",
    match: (p) => p === "/hedge" || p.startsWith("/hedge/"),
  },
  {
    href: "/receipts",
    label: "Proof",
    icon: "target",
    hint: "What Brace quoted before each print, and what happened",
    match: (p) => p === "/receipts" || p.startsWith("/r/") || p === "/calibration",
  },
];

const byHref = (href: string) => NAV.find((n) => n.href === href)!;

/** Phone tab bar: home first, then the sections a trader opens most. Every section is also in the header's section row. */
export const TABS: NavItem[] = [byHref("/app"), byHref("/markets"), byHref("/trade/SOL"), byHref("/events"), byHref("/portfolio")];

/**
 * The category bar under the header. Asset classes filter the markets list;
 * event categories filter the calendar. One row, the way Polymarket puts
 * its topics under the search.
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
  ],
  predictions: [
    { href: "/predictions", label: "World and odds", match: (p: string) => p === "/predictions" },
  ],
  hedge: [
    { href: "/hedge", label: "Hedge", match: (p: string) => p === "/hedge" },
    { href: "/hedge/neutralize", label: "Neutralize", match: (p: string) => p === "/hedge/neutralize" },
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
