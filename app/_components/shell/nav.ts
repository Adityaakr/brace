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
  { href: "/today", label: "Today", icon: "today", hint: "Your book into the next prints, and one tap to cover it", match: (p) => p === "/today" },
  { href: "/events", label: "Events", icon: "calendar", hint: "Every release that moves a perp: macro, rates, earnings", match: (p) => p === "/events" || p.startsWith("/e/") },
  {
    href: "/markets",
    label: "Markets",
    icon: "markets",
    hint: "Every Phoenix perp, the liquidation board and the odds that price events",
    match: (p) => p.startsWith("/markets") || p === "/board",
  },
  { href: "/risk", label: "My risk", icon: "risk", hint: "Liq odds for your positions, per event", match: (p) => p === "/risk" || p.startsWith("/w/") },
  {
    href: "/receipts",
    label: "Proof",
    icon: "target",
    hint: "What Brace quoted before each print, and what happened",
    match: (p) => p === "/receipts" || p.startsWith("/r/") || p === "/calibration",
  },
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

/** Where "My risk" goes once a book has been opened on this device. */
export const LAST_BOOK_KEY = "brace.book.last";
/** The same address as a cookie, so server-rendered pages (Today, a market, an event) can show *your* exposure. */
export const BOOK_COOKIE = "brace_book";
