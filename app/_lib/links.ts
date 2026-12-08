import { keyFromPositionId } from "@/lib/trade/seed";

/** The Neutralize ticket for one position through one event, or undefined when the position id carries no ticket key. */
export function neutralizeHref(address: string, positionId: string, eventSlug: string, fix?: { leverage: number }): string | undefined {
  const key = keyFromPositionId(positionId);
  if (!key) return undefined;
  const base = `/w/${encodeURIComponent(address)}/n/${encodeURIComponent(key)}?e=${eventSlug}`;
  // "Fix my odds": open on Timeout, cutting to the leverage that meets the accepted odds through the hold.
  return fix ? `${base}&play=timeout&lev=${fix.leverage}` : base;
}

/** A calendar row's page: the liq-odds event id when the engine models it, else the calendar id. */
export function eventHref(row: { id: string; eventId?: string }): string {
  return `/e/${encodeURIComponent(row.eventId ?? row.id)}`;
}

/** The alerts page with a rule for this one release prefilled ("Alert me before it"). */
export function alertHref(row: { id: string; eventId?: string }): string {
  return `/alerts?e=${encodeURIComponent(row.eventId ?? row.id)}`;
}

/** The trade terminal for one market. */
export function tradeHref(symbol: string): string {
  return `/trade/${encodeURIComponent(symbol)}`;
}

/**
 * The Hedge and Neutralize section on one release; with a book's address and a
 * position id, priced on that position (read from Phoenix, signed only by its owner).
 */
export function hedgeHref(opts: { eventId?: string; address?: string; positionId?: string; tab?: "hedge" | "neutralize" } = {}): string {
  const q = new URLSearchParams();
  const key = opts.positionId ? keyFromPositionId(opts.positionId) : null;
  if (opts.address && key) {
    q.set("a", opts.address);
    q.set("pos", key);
  }
  if (opts.eventId) q.set("e", opts.eventId);
  const qs = q.toString();
  return `${opts.tab === "neutralize" ? "/hedge/neutralize" : "/hedge"}${qs ? `?${qs}` : ""}`;
}
