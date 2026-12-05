import { connection } from "next/server";
import { usageWeek } from "@/lib/stats/usage";

/**
 * GET /stats: Brace's usage over the last seven UTC days, today included
 * (lib/stats/usage): distinct wallets viewed and their views, liq-odds quotes
 * served, Phoenix orders confirmed and World hedges landed, each order and
 * hedge counted once by its signature. Totals, then one row per day.
 * Wallets and signatures are counted from keyed digests; none is listed.
 */
export async function GET() {
  await connection();
  try {
    const week = await usageWeek(Date.now());
    return Response.json(week, {
      headers: { "cache-control": "public, s-maxage=60, stale-while-revalidate=300", "access-control-allow-origin": "*" },
    });
  } catch (err) {
    console.error("[stats]", err instanceof Error ? err.message : err);
    return Response.json({ error: "Usage counts are unavailable: Brace's storage did not answer." }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
