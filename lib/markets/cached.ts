/**
 * Cross-request caches for server components. `use cache` shares one result
 * per event across every visitor of every page for 15 s, so the slate costs
 * Kalshi about one call per event per 15 s per region, not one per page view.
 */
import { cacheLife, cacheTag } from "next/cache";
import type { EventKind } from "@/lib/types";
import { eventOdds } from "./service";
import type { EventOdds } from "./types";

export async function liveEventOdds(id: string, kind: EventKind, releaseAt: number): Promise<EventOdds | null> {
  "use cache: remote";
  cacheLife({ stale: 30, revalidate: 15, expire: 600 });
  cacheTag(`odds:${id}`);
  return eventOdds({ id, kind, releaseAt });
}
