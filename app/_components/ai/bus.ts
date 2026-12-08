import type { ChatContext } from "@/lib/ai/types";

/** One window event opens Brace AI from anywhere: the header button, an event page, a market page. */
export const OPEN_EVENT = "brace-ai:open";

export interface OpenRequest {
  /**
   * What the page is about; the server tells the model, the panel shows it as a chip. `null`
   * clears an earlier context (the header on a page about nothing in particular).
   */
  context?: ChatContext | null;
  /** Human label for the context chip ("Fed decision", "SOL"). */
  label?: string;
  /** The opener's question: the panel offers it first among its suggestions, and never types it in or sends it. */
  prompt?: string;
}

export function openBraceAi(req: OpenRequest = {}): void {
  window.dispatchEvent(new CustomEvent<OpenRequest>(OPEN_EVENT, { detail: req }));
}

/** Warm the panel's chunk before the first click (hover, focus, idle). */
export function preloadPanel(): void {
  void import("./AskPanel");
}

/** The page context implied by a path: /e/{id}, /markets/{SYM}, /trade/{SYM}. */
export function contextFromPath(path: string): ChatContext | undefined {
  const e = /^\/e\/([a-z0-9][a-z0-9-]{1,80})\/?$/.exec(path);
  if (e) return { kind: "event", id: e[1]! };
  const m = /^\/(?:markets|trade)\/([A-Za-z0-9]{1,16})\/?$/.exec(path);
  if (m && m[1]!.toLowerCase() !== "predictions") return { kind: "market", symbol: m[1]!.toUpperCase() };
  return undefined;
}
