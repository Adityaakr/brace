import { instrument } from "@/lib/stats/counters";
import { connection } from "next/server";
import { world } from "@/lib/world/client";
import type { WorldStatus } from "@/lib/world/types";

/**
 * GET /api/world/status: whether World quotes are live on this deployment.
 * Never echoes the key or the upstream hosts.
 */
async function handleGET() {
  await connection();
  const w = world();
  const body: WorldStatus = !w.configured
    ? { configured: false, state: "unavailable", note: w.config.reason ?? "World quotes unavailable." }
    : w.down
      ? { configured: true, state: "down", note: "World is not answering right now." }
      : { configured: true, state: "live", note: "Live World markets, signed in your own wallet." };
  return Response.json(body, { headers: { "cache-control": "public, max-age=0, s-maxage=30, stale-while-revalidate=60" } });
}

export const GET = instrument("world/status", handleGET);
