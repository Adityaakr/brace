/**
 * "What's live, what's next" as a dated changelog. Every shipped line names the
 * day it went live and the commit on main that shipped it; every planned line
 * names its target date. The judging text asks what was built during the
 * hackathon, and this answers it on the page, one commit link at a time.
 *
 * Keep it honest:
 * - A line moves from `next` to `live` only in the same push that ships it
 *   working on mainnet, with that commit's short hash (`git log --oneline main`).
 * - `commit` must be a commit on main. `pnpm test` checks the shape; locally,
 *   `app/_lib/changelog.test.ts` also checks each hash exists in git history.
 * - Dates are the day the commit landed (YYYY-MM-DD, UTC+5:30 as committed).
 */
export const REPO = "https://github.com/Adityaakr/brace";

/** The day Brace's first commit landed. */
export const STARTED = "2026-12-03";

export interface LiveItem {
  text: string;
  /** Day it went live, YYYY-MM-DD. */
  since: string;
  /** Short hash of the commit on main that shipped it. */
  commit: string;
  /** Where to see it in the product. */
  href?: string;
}

export interface PlannedItem {
  text: string;
  /** Target day, YYYY-MM-DD, or "after-judging". */
  target: string;
  /** A commit that already shipped part of it (devnet, API only). */
  commit?: string;
  /** What exists today, one short clause. */
  note?: string;
}

/** Newest first. */
export const LIVE: LiveItem[] = [
  { text: "Share the liquidation board as a link or an image, with live numbers", since: "2026-12-05", commit: "e877860", href: "/board" },
  { text: "Liq odds embed card for any wallet's perps tab", since: "2026-12-05", commit: "19d7339" },
  { text: "Jupiter Perps positions priced by Brace, read-only", since: "2026-12-05", commit: "72bd244", href: "/portfolio" },
  { text: "Timeout: cut leverage now, get a one-tap restore when the window closes", since: "2026-12-05", commit: "40d121b", href: "/portfolio" },
  { text: "Custom alert rules per wallet: odds line, hold or window, lead time, channel", since: "2026-12-05", commit: "56c8ec9", href: "/alerts" },
  { text: "Brace AI opens with a question about the page you're on", since: "2026-12-05", commit: "ac64432" },
  { text: "The next two weeks of releases as a heat calendar", since: "2026-12-05", commit: "267eaeb", href: "/events" },
  { text: "Prediction markets as a reader, every question filterable", since: "2026-12-05", commit: "74e8ad9", href: "/predictions" },
  { text: "Brace AI, an assistant grounded in Brace's live data", since: "2026-12-05", commit: "120c5c6" },
  { text: "Neutralize ticket: risk, method, before and after, one action", since: "2026-12-05", commit: "dcf1731", href: "/portfolio" },
  { text: "Live portfolio with PnL, histories and event risk", since: "2026-12-04", commit: "0dd4d46", href: "/portfolio" },
  { text: "Trade terminal for every Phoenix perp, releases on the chart", since: "2026-12-04", commit: "af4873a", href: "/trade" },
  { text: "Every Phoenix action simulated before you sign", since: "2026-12-04", commit: "a0d6044", href: "/trade" },
  { text: "Event hub with a page for every row", since: "2026-12-04", commit: "a89a50a", href: "/events" },
  { text: "Every market with its next event and event risk", since: "2026-12-04", commit: "94a4c58", href: "/markets" },
  { text: "Liq-odds engine with every input visible", since: "2026-12-03", commit: "6c074a9", href: "/markets" },
  { text: "Receipts: every Phoenix position quoted before the print, scored after", since: "2026-12-03", commit: "4842d85", href: "/receipts" },
  { text: "Pre-event alerts by browser push, email and Telegram", since: "2026-12-03", commit: "020ac72", href: "/alerts" },
  { text: "Public read-only odds API", since: "2026-12-03", commit: "0013816", href: "/api/v1/odds?symbol=SOL&leverage=20&side=long" },
  { text: "Verified market calendar across ten categories", since: "2026-12-03", commit: "da0d162", href: "/events" },
];

export const NEXT: PlannedItem[] = [
  { text: "A Blink that opens your liq odds in Solflare, Phantom and Backpack", target: "2026-12-07", commit: "19d7339", note: "Action built and simulated; wallet sign-off pending" },
  { text: "A receipt after every high-impact release, scheduled with retries", target: "2026-12-07", commit: "94ba438", note: "judging-week releases and a watchdog built" },
  { text: "Hedge and Floor bought on World from the ticket", target: "2026-12-07", commit: "c1c7018", note: "quotes priced" },
  { text: "Quotes committed on Solana before each release", target: "2026-12-07", commit: "30fe8f8", note: "built, waiting for the commit key" },
  { text: "Game day: World sports positions with a one-tap cash out", target: "2026-12-08" },
];

export const LATER: PlannedItem[] = [
  { text: "Timeout without custody: sign once, a keeper cuts and restores", target: "after-judging", commit: "0298d09", note: "devnet-tested" },
  { text: "A wallet embed pilot inside a perps tab", target: "after-judging" },
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-05" → "Dec 5". Pure string math, so server and client agree. */
export function fmtDay(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd === "after-judging" ? "After judging" : ymd;
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}`;
}

export const commitUrl = (hash: string) => `${REPO}/commit/${hash}`;

/** Live lines grouped by day, newest day first, keeping the list's order inside a day. */
export function byDay(items: LiveItem[]): { day: string; items: LiveItem[] }[] {
  const out: { day: string; items: LiveItem[] }[] = [];
  for (const it of [...items].sort((a, b) => (a.since < b.since ? 1 : a.since > b.since ? -1 : 0))) {
    const last = out.at(-1);
    if (last && last.day === it.since) last.items.push(it);
    else out.push({ day: it.since, items: [it] });
  }
  return out;
}
