import type { IconName } from "../Icon";

/** The product's sections, in sidebar order. `match` decides the active item. */
export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  hint: string;
  match: (path: string) => boolean;
  /** Shown in the phone tab bar; the rest sit under "More". */
  primary?: boolean;
}

export const NAV: NavItem[] = [
  { href: "/today", label: "Today", icon: "today", hint: "The next print, the board and what moved", match: (p) => p === "/today", primary: true },
  { href: "/events", label: "Events", icon: "calendar", hint: "Macro, rates, earnings and crypto, by day", match: (p) => p === "/events" || p.startsWith("/e/"), primary: true },
  { href: "/markets", label: "Markets", icon: "markets", hint: "Every Phoenix perp and the prediction markets that price events", match: (p) => p.startsWith("/markets"), primary: true },
  { href: "/risk", label: "My risk", icon: "risk", hint: "Liq odds for any wallet, per event", match: (p) => p === "/risk" || p.startsWith("/w/"), primary: true },
  { href: "/board", label: "Board", icon: "board", hint: "Open interest at risk into each event", match: (p) => p === "/board" },
  { href: "/receipts", label: "Receipts", icon: "receipt", hint: "What each print did to the book", match: (p) => p === "/receipts" || p.startsWith("/r/") },
  { href: "/calibration", label: "Accuracy", icon: "target", hint: "Quoted odds against what happened", match: (p) => p === "/calibration" },
  { href: "/alerts", label: "Alerts", icon: "bell", hint: "A heads-up before the print", match: (p) => p === "/alerts" },
];

/** Where "My risk" goes once a book has been opened on this device. */
export const LAST_BOOK_KEY = "brace.book.last";
