import { connection } from "next/server";
import { statsApiAuthorized } from "@/lib/stats/auth";
import { instrument } from "@/lib/stats/counters";
import { parseRange, statsReport } from "@/lib/stats/query";

/**
 * GET /api/admin/volume?since=YYYY-MM-DD&until=YYYY-MM-DD (or ?days=30, ?since=all)
 * Trading volume only: totals (filled and submitted notional USD, trades,
 * unique traders, builder fees), by day, market, venue and kind.
 * Auth: `Authorization: Bearer $BRACE_ADMIN_TOKEN` (or a cron secret).
 */
async function handleGET(request: Request) {
  await connection();
  if (!statsApiAuthorized(request.headers.get("authorization"))) return Response.json({ error: "unauthorized" }, { status: 401 });
  const q = new URL(request.url).searchParams;
  const range = parseRange({ from: q.get("from"), to: q.get("to"), since: q.get("since"), until: q.get("until"), days: q.get("days") });
  try {
    const r = await statsReport(range);
    const { totals, byDay, byMarket, byVenue, byKind, byPlay, flows } = r.trading;
    return Response.json(
      { v: 1, range: r.range, asOf: r.asOf, database: r.database, totals, byDay, byMarket, byVenue, byKind, byPlay, flows },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (err) {
    console.error("[admin/volume]", err);
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}

export const GET = instrument("admin/volume", handleGET);
