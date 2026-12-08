/**
 * World's live markets for the Predictions page's lead board, read on the
 * server through Brace's World client (the key never reaches the browser).
 * The categories are read in parallel, each cached 30 s per instance and
 * shared with the crowd strip's reads (WorldClient.categoryEvents).
 *
 *   off   World is not configured on this deployment (no key, as in CI)
 *   down  World is configured but no category answered in time
 *   ok    the sections World answered for; a failing category is left out
 */
import { STATIC_ROWS } from "@/lib/calendar/calendar";
import { BOARD_CATEGORIES, worldBoard, type BoardSection } from "@/lib/world/board";
import { world } from "@/lib/world/client";
import { worldEventFor } from "@/lib/world/events";
import type { WorldEvent } from "@/lib/world/types";
import { eventHref } from "./links";

export type WorldBoardRead = { state: "off"; reason: string } | { state: "down" } | { state: "ok"; sections: BoardSection[]; asOf: number };

/** How long the page waits for World's listings; past it the board says World is not answering (the read still fills the cache). */
const WAIT_MS = 2_500;

export async function getWorldBoard(now: number): Promise<WorldBoardRead> {
  const w = world();
  if (!w.configured) return { state: "off", reason: w.config.reason ?? "World quotes are off on this deployment." };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reads = Promise.all(BOARD_CATEGORIES.map(async (category) => ({ category, events: await w.categoryEvents(category).catch(() => null) })));
  const got = await Promise.race([reads, new Promise<null>((r) => (timer = setTimeout(() => r(null), WAIT_MS)))]).finally(() => clearTimeout(timer));
  const ok = (got ?? []).filter((g): g is { category: (typeof BOARD_CATEGORIES)[number]; events: WorldEvent[] } => g.events !== null);
  if (!ok.length) return { state: "down" };
  return { state: "ok", sections: worldBoard(ok, now), asOf: now };
}

/** Brace's event page for a World event ticker (the Fed meeting it prices), where the in-app World ticket lives; null when Brace has none. */
export function braceEventFor(ticker: string): string | null {
  const row = STATIC_ROWS.find((r) => worldEventFor(r.id)?.ticker === ticker);
  return row ? eventHref(row) : null;
}
