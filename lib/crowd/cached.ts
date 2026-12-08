/**
 * Cross-request caches for server components. `use cache` shares one result
 * across every visitor for 60 s, on top of the per-instance HttpClient cache,
 * so a busy Odds tab costs each source about one read per minute per region.
 */
import { cacheLife, cacheTag } from "next/cache";
import { crowd, type SourcePick } from "./service";
import type { CrowdBoard, CrowdMarket, CrowdTopic } from "./types";

export async function cachedCrowdBoard(topic?: CrowdTopic, source: SourcePick = "all"): Promise<CrowdBoard> {
  "use cache: remote";
  cacheLife({ stale: 30, revalidate: 60, expire: 900 });
  cacheTag("crowd", `crowd:${topic ?? "all"}`);
  return crowd().board({ topic, source });
}

/** Crowd questions that resolve on one calendar event, best source first (or every source with "all"). */
export async function cachedEventCrowd(kind: string, releaseAt: number, source: SourcePick = "all", symbol?: string): Promise<CrowdMarket[]> {
  "use cache: remote";
  cacheLife({ stale: 30, revalidate: 60, expire: 900 });
  cacheTag("crowd", `crowd:event:${kind}:${releaseAt}`);
  return crowd().forEvent({ kind, releaseAt, symbol }, { source });
}

/** The crowd's touch ladders for an asset (SOL, BTC, ETH), soonest expiry first. */
export async function cachedTouchLadders(asset: string): Promise<CrowdMarket[]> {
  "use cache: remote";
  cacheLife({ stale: 30, revalidate: 60, expire: 900 });
  cacheTag("crowd", `crowd:touch:${asset}`);
  return crowd().touchLadders(asset);
}
