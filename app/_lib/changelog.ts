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
  { text: "A portfolio that never hides a position: each source says when it fails, keeps its last copy and retries", since: "2026-12-08", commit: "38ce2e5", href: "/portfolio" },
  { text: "Hedge and Neutralize in one section: price a hedge, see the payoff, open the ticket", since: "2026-12-08", commit: "7dacee8", href: "/hedge" },
  { text: "Every on-chain action tested end to end: 19 of 19 on devnet, signatures read back", since: "2026-12-08", commit: "3798553", href: "/docs/ONCHAIN-PROOF.md" },
  { text: "World's live markets lead the crowd strip, deduped against odds data", since: "2026-12-08", commit: "65cb787", href: "/predictions" },
  { text: "Brace on its own domain, bracemarkets.com", since: "2026-12-08", commit: "be75e80" },
  { text: "An internal security review of the Timeout program: each finding tested, then fixed or stated", since: "2026-12-08", commit: "02b61b0", href: "/docs/SECURITY.md" },
  { text: "Brace AI as an agent workspace: its steps, data cards, linked sources and follow-ups", since: "2026-12-08", commit: "2196204" },
  { text: "A calmer landing: one entrance on load, sections that reveal once", since: "2026-12-08", commit: "f3c6857", href: "/" },
  { text: "Every doc readable by agents: llms.txt, a judge manifest and an OpenAPI spec", since: "2026-12-08", commit: "fffbd08", href: "/llms.txt" },
  { text: "Hedge on World from every event page, signed in your own wallet", since: "2026-12-08", commit: "52cd40f", href: "/events" },
  { text: "A cold trade terminal paints within 3 seconds: your reads go first", since: "2026-12-08", commit: "5660758", href: "/trade" },
  { text: "Phoenix and World lead every page; Jupiter and the rest are labelled odds data", since: "2026-12-08", commit: "db4656c", href: "/predictions" },
  { text: "The Brace Markets mark across the app, cards and icons", since: "2026-12-08", commit: "c602d48" },
  { text: "Live World Up/Down rounds on the trade page, bought in your wallet", since: "2026-12-08", commit: "ea48e4a", href: "/trade" },
  { text: "Share the liquidation board as a link or an image, with live numbers", since: "2026-12-05", commit: "4d3acf0", href: "/board" },
  { text: "Fix my odds on every open position: Timeout at the leverage the hold allows", since: "2026-12-05", commit: "a5a7dc0", href: "/portfolio" },
  { text: "Liq odds embed card for any wallet's perps tab", since: "2026-12-05", commit: "78e0da9" },
  { text: "Jupiter Perps positions priced by Brace, read-only", since: "2026-12-05", commit: "6ac17c9", href: "/portfolio" },
  { text: "Releases drawn as bands on the trade chart, two weeks ahead", since: "2026-12-05", commit: "1ce526b", href: "/trade" },
  { text: "Timeout: cut leverage now, get a one-tap restore when the window closes", since: "2026-12-05", commit: "2ae5f71", href: "/portfolio" },
  { text: "Custom alert rules per wallet: odds line, hold or window, lead time, channel", since: "2026-12-05", commit: "0befe9d", href: "/alerts" },
  { text: "The model replayed on two years of CPI, jobs and Fed releases", since: "2026-12-05", commit: "e5cdfca", href: "/proof" },
  { text: "Brace AI opens with a question about the page you're on", since: "2026-12-05", commit: "ebf3bf6" },
  { text: "Event deck on the terminal: leverage heat, crowd moves, OI at risk", since: "2026-12-05", commit: "c9a41c5", href: "/trade" },
  { text: "The next two weeks of releases as a heat calendar", since: "2026-12-05", commit: "522af3f", href: "/events" },
  { text: "Prediction markets as a reader, every question filterable", since: "2026-12-05", commit: "3990d8f", href: "/predictions" },
  { text: "Brace AI, an assistant grounded in Brace's live data", since: "2026-12-05", commit: "99b4b7e" },
  { text: "Neutralize ticket: risk, method, before and after, one action", since: "2026-12-05", commit: "cb00566", href: "/portfolio" },
  { text: "Live portfolio with PnL, histories and event risk", since: "2026-12-04", commit: "7c85507", href: "/portfolio" },
  { text: "Trade terminal for every Phoenix perp, releases on the chart", since: "2026-12-04", commit: "734b0f2", href: "/trade" },
  { text: "Every Phoenix action simulated before you sign", since: "2026-12-04", commit: "d86a154", href: "/trade" },
  { text: "Event hub with a page for every row", since: "2026-12-04", commit: "ae26bb2", href: "/events" },
  { text: "Every market with its next event and event risk", since: "2026-12-04", commit: "aeb9904", href: "/markets" },
  { text: "Liq-odds engine with every input visible", since: "2026-12-03", commit: "d3479ed", href: "/markets" },
  { text: "Receipts: every Phoenix position quoted before the print, scored after", since: "2026-12-03", commit: "1ae7ff9", href: "/receipts" },
  { text: "Pre-event alerts by browser push, email and Telegram", since: "2026-12-03", commit: "9ea080f", href: "/alerts" },
  { text: "Public read-only odds API", since: "2026-12-03", commit: "f2335f2", href: "/api/v1/odds?symbol=SOL&leverage=20&side=long" },
  { text: "Verified market calendar across ten categories", since: "2026-12-03", commit: "73460a8", href: "/events" },
];

/**
 * In progress, nearest first. A line with `commit` has part of it on main
 * already; its `note` says which part, and what it still waits on.
 */
export const NEXT: PlannedItem[] = [
  { text: "Sign in with your wallet: Solflare and Phantom first", target: "2026-12-09" },
  { text: "Quotes committed on Solana before each release", target: "2026-12-09", commit: "4e785b4", note: "built; the first commitment with positions is before the Fed" },
  { text: "A receipt after every high-impact release, scheduled with retries", target: "2026-12-09", commit: "ed0a041", note: "built; storage not yet on the live site" },
  { text: "A Blink that opens your liq odds in Solflare, Phantom and Backpack", target: "2026-12-10", commit: "78e0da9", note: "Action built and simulated; Dialect registration pending" },
];

export const LATER: PlannedItem[] = [
  { text: "Timeout without custody: sign once, a keeper cuts and restores", target: "after-judging", commit: "ae1335d", note: "devnet-tested" },
  { text: "Game day: World sports positions with a one-tap cash out", target: "after-judging" },
  { text: "A wallet embed pilot inside a perps tab", target: "after-judging" },
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Day N of the build, counting STARTED as day 1. Pure date math: no clock read. */
export function buildDay(ymd: string): number {
  const at = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return Math.round((at(ymd) - at(STARTED)) / 86_400_000) + 1;
}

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
