import type { OpenRequest } from "./bus";
import { contextFromPath } from "./bus";

/**
 * The question each page starts Brace AI with. Opening the assistant from the
 * header, the phone button or a page's own "Ask" slot offers one question about
 * the page the user is on ("What does this release do to my book?" on an event
 * page) as the first suggestion, with three more under it. Nothing is typed in
 * for the user and nothing is sent until they pick one or ask their own.
 *
 * Every question is answerable from Brace AI's tools: events, markets, crowd
 * odds, liq odds and the signed-in user's own positions. Pure and tiny (a few
 * regex tests), so it runs on every click with no data fetch.
 */
export interface PageQuestions {
  /** What the panel's context chip says ("Portfolio", "SOL", "This event"). */
  label: string;
  /** The first suggestion. */
  prompt: string;
  /** Three more one-tap questions for the empty panel. */
  more: string[];
}

const SYMBOL = /^\/(?:markets|trade)\/([A-Za-z0-9]{1,16})\/?$/;

const HOME: PageQuestions = {
  label: "Brace Markets",
  prompt: "What are the riskiest events for leveraged positions this week?",
  more: ["Which markets are most at risk into the next print?", "Explain liq odds in plain words", "How exposed are my positions this week?"],
};

/** Exact paths first, then prefixes; the first match wins. */
const PAGES: { match: (path: string) => boolean; q: PageQuestions }[] = [
  { match: (p) => p === "/" || p === "/app", q: HOME },
  {
    match: (p) => p === "/portfolio" || p.startsWith("/portfolio/"),
    q: {
      label: "Portfolio",
      prompt: "What does the next release do to my book?",
      more: ["Which of my positions is closest to liquidation?", "What leverage keeps each of my positions under 1% liq odds?", "What else lands this week that moves my markets?"],
    },
  },
  {
    match: (p) => /^\/w\/[^/]+\/n\//.test(p),
    q: {
      label: "Neutralize",
      prompt: "What leverage keeps my position under 1% liq odds through the next release?",
      more: ["How does Timeout differ from a hedge?", "What does the crowd price for the next release?", "What does the next release do to my book?"],
    },
  },
  {
    match: (p) => p.startsWith("/w/"),
    q: {
      label: "This wallet",
      prompt: "What are 10x and 20x liq odds through the next release on the markets this wallet trades?",
      more: ["When is the next release, and what does the crowd price?", "Explain how a liquidation price is worked out", "Which markets are most at risk into the next print?"],
    },
  },
  {
    match: (p) => p === "/trade",
    q: {
      label: "Trade",
      prompt: "Which market is safest to hold at 10x through the next release?",
      more: ["Which markets are most at risk into the next print?", "What's the highest leverage under 1% liq odds on SOL?", "What are the biggest events this week?"],
    },
  },
  {
    match: (p) => p === "/events",
    q: {
      label: "Events",
      prompt: "Which events this week move Phoenix markets the most?",
      more: ["When is the next Fed decision, and what does the crowd price?", "What lands tomorrow?", "Which markets does CPI move most?"],
    },
  },
  {
    match: (p) => p === "/markets",
    q: {
      label: "Markets",
      prompt: "Which markets carry the highest liq odds into the next print?",
      more: ["Which markets have the most open interest?", "Where is funding most extreme right now?", "What's the next event for SOL, BTC and ETH?"],
    },
  },
  {
    match: (p) => p === "/predictions",
    q: {
      label: "Predictions",
      prompt: "What does the crowd price for the next Fed decision?",
      more: ["What does the crowd price for SOL this week?", "Which crowd market moves Phoenix the most?", "Where do the crowd and Brace's model disagree?"],
    },
  },
  {
    match: (p) => p === "/board",
    q: {
      label: "Liquidation board",
      prompt: "Which Phoenix markets carry the most open interest near liquidation into the next print?",
      more: ["What does the next print do to a 20x SOL long?", "When is the next release, and what does the crowd price?", "Explain liq odds in plain words"],
    },
  },
  {
    match: (p) => p === "/hedge" || p.startsWith("/hedge/"),
    q: {
      label: "Hedge",
      prompt: "Should I hedge or neutralize my position before the next release?",
      more: ["What does the next release do to my book?", "What leverage keeps my position under 1% liq odds through the next release?", "When is the next Fed decision, and what does the crowd price?"],
    },
  },
  {
    match: (p) => p === "/receipts" || p.startsWith("/r/") || p === "/calibration",
    q: {
      label: "Receipts",
      prompt: "How did the last release move Phoenix markets, and what did Brace price before it?",
      more: ["How does Brace score its liq odds after a release?", "When is the next release Brace will publish a receipt for?", "Explain the difference between touch and finish"],
    },
  },
  {
    match: (p) => p === "/alerts",
    q: {
      label: "Alerts",
      prompt: "Which of my positions would get an alert before the next release?",
      more: ["When is the next release?", "What liq odds line should I alert on at 10x?", "What does the next release do to my book?"],
    },
  },
];

/** Calendar id prefixes ("fed-2026-12-09") and the name a question uses for them. */
const EVENT_NAMES: Record<string, string> = {
  fed: "the Fed decision",
  fomc: "the Fed decision",
  ecb: "the ECB decision",
  boe: "the BoE decision",
  boj: "the BoJ decision",
  boc: "the BoC decision",
  snb: "the SNB decision",
  cpi: "CPI",
  "core-cpi": "core CPI",
  pce: "PCE",
  "core-pce": "core PCE",
  ppi: "PPI",
  jobs: "the jobs report",
  payrolls: "the jobs report",
  gdp: "GDP",
  retail: "retail sales",
  claims: "jobless claims",
};

/**
 * What a question calls an event, from its id alone: "fed-2026-12-09" is "the
 * Fed decision", "earnings-avgo-2026-12-09" is "AVGO earnings". Null when the
 * id is not one the calendar writes, so the caller says "this event".
 */
export function eventName(id: string): string | null {
  const m = /^([a-z0-9-]+?)-(\d{4}-\d{2}-\d{2})$/.exec(id);
  if (!m) return null;
  const key = m[1]!;
  if (key.startsWith("earnings-") && key.length > 9) return `${key.slice(9).toUpperCase()} earnings`;
  return EVENT_NAMES[key] ?? null;
}

const cap = (s: string) => s.replace(/^the /, "The ").replace(/^[a-z]/, (c) => c.toUpperCase());

/** The questions about one event, named when the id says what it is. */
export function eventQuestions(id: string): PageQuestions {
  const name = eventName(id);
  const it = name ?? "this release";
  return {
    label: name ? cap(name.replace(/^the /, "")) : "This event",
    prompt: `What does ${it} do to my book?`,
    more: [
      `When is ${name ?? "it"}, and what does the crowd price?`,
      `Which Phoenix markets does ${name ?? "it"} move most?`,
      `What are 10x and 20x liq odds through ${name ?? "it"}?`,
    ],
  };
}

/** The questions for a pathname (no query string). Event and market pages name their subject. */
export function pageQuestions(path: string): PageQuestions {
  const clean = path.split(/[?#]/)[0]!.replace(/\/+$/, "") || "/";
  const ev = /^\/e\/([a-z0-9][a-z0-9-]{1,80})$/.exec(clean);
  if (ev) return eventQuestions(ev[1]!);
  const m = SYMBOL.exec(clean);
  if (m && m[1]!.toLowerCase() !== "predictions") {
    const sym = m[1]!.toUpperCase();
    return {
      label: sym,
      prompt: `How risky is a 20x ${sym} long through the next event?`,
      more: [`What's the next event that moves ${sym}?`, `What's the highest leverage under 1% liq odds on ${sym}?`, `${sym}: funding, open interest and 24h move`],
    };
  }
  return PAGES.find((x) => x.match(clean))?.q ?? HOME;
}

/** The open request for the page the user is on: its context, chip label and question. */
export function openRequestFor(path: string): OpenRequest {
  const clean = path.split(/[?#]/)[0]!;
  const q = pageQuestions(clean);
  const context = contextFromPath(clean) ?? (clean === "/" ? null : { kind: "page" as const, path: clean.slice(0, 121) });
  return { context, label: q.label, prompt: q.prompt };
}
