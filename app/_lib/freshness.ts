/**
 * When a page that is already on screen has to re-read the server.
 *
 * Every live page renders its data per request (Partial Prerendering: a static
 * shell from the CDN, the data streamed in by the function), so a load that
 * reaches the server is always current. Three ways of arriving skip the server
 * and show a render from earlier, which a manual refresh then corrects:
 *
 *   1. Back/Forward inside the app: Next's router restores the earlier render
 *      from its client cache and ignores its stale time by design.
 *   2. Back/Forward from another site: the browser reuses the document from
 *      its back-forward cache or its HTTP cache (history loads skip
 *      revalidation), with the data streamed into it on the first visit.
 *   3. Coming back to a tab left open (including the address bar's "switch
 *      to tab"): the page is as old as the last load, possibly of an older deploy.
 *
 * In each case the page shows at once and then re-reads the server with
 * router.refresh(): one RSC request that replaces the data in place and keeps
 * client state. If a new deploy went live meanwhile, Next sees the build id
 * change on that response and loads the new deploy in full.
 */

/** A page restored from history is refreshed when its data is at least this old. */
export const HISTORY_MAX_AGE_MS = 30_000;

/** A tab coming back into view is refreshed after being hidden at least this long. */
export const HIDDEN_MAX_AGE_MS = 60_000;

/** True when data read at `readAt` (epoch ms; undefined when unknown) is too old to show as is. */
export function isStale(readAt: number | undefined, now: number, maxAgeMs: number): boolean {
  return readAt === undefined || now - readAt >= maxAgeMs;
}

/** The parts of PerformanceNavigationTiming this module reads. */
export interface NavEntry {
  type: string;
  transferSize: number;
}

/**
 * True when the document itself came from the browser's HTTP cache on a
 * Back/Forward load (no bytes over the network), so the data in it is from
 * the earlier visit.
 */
export function isCachedHistoryLoad(nav: NavEntry | undefined): boolean {
  return nav?.type === "back_forward" && nav.transferSize === 0;
}

/** The parts of an Element this module reads. */
export interface FocusTarget {
  tagName: string;
  isContentEditable?: boolean;
}

/**
 * True while the visitor is typing into a field. A refresh keeps client state,
 * but across a deploy it becomes a full load, so it waits until the field
 * loses focus (the next return to the page tries again).
 */
export function isEditing(el: FocusTarget | null | undefined): boolean {
  if (!el) return false;
  const tag = el.tagName.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
}
