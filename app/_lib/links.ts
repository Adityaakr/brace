import { keyFromPositionId } from "@/lib/trade/seed";

/** The Neutralize ticket for one position through one event, or undefined when the position id carries no ticket key. */
export function neutralizeHref(address: string, positionId: string, eventSlug: string): string | undefined {
  const key = keyFromPositionId(positionId);
  return key ? `/w/${encodeURIComponent(address)}/n/${encodeURIComponent(key)}?e=${eventSlug}` : undefined;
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
