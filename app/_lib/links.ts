import { keyFromPositionId } from "@/lib/trade/seed";

/** The Neutralize ticket for one position through one event, or undefined when the position id carries no ticket key. */
export function neutralizeHref(address: string, positionId: string, eventSlug: string): string | undefined {
  const key = keyFromPositionId(positionId);
  return key ? `/w/${encodeURIComponent(address)}/n/${encodeURIComponent(key)}?e=${eventSlug}` : undefined;
}
