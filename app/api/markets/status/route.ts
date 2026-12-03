import { connection } from "next/server";
import { snapshot } from "@/lib/markets/metrics";
import { registry } from "@/lib/markets/registry";

/** GET /api/markets/status: venue states and this instance's upstream counters. */
export async function GET() {
  await connection();
  return Response.json(
    { venues: registry().statuses(), upstream: snapshot(), at: Date.now() },
    { headers: { "cache-control": "private, no-store" } },
  );
}
