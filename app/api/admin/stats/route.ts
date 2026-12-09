import { connection } from "next/server";
import { statsApiAuthorized } from "@/lib/stats/auth";
import { instrument } from "@/lib/stats/counters";
import { parseRange, statsReport } from "@/lib/stats/query";

/**
 * GET /api/admin/stats?from=YYYY-MM-DD&to=YYYY-MM-DD (or ?days=30, ?from=all)
 * Brace's internal stats for the range (lib/stats/query.ts): trading volume,
 * traffic, the funnel, product usage, retention.
 * Auth: `Authorization: Bearer $BRACE_ADMIN_TOKEN` (or a cron secret).
 */
async function handleGET(request: Request) {
  await connection();
  if (!statsApiAuthorized(request.headers.get("authorization"))) return Response.json({ error: "unauthorized" }, { status: 401 });
  const q = new URL(request.url).searchParams;
  const range = parseRange({ from: q.get("from"), to: q.get("to"), since: q.get("since"), until: q.get("until"), days: q.get("days") });
  try {
    return Response.json(await statsReport(range), { headers: { "cache-control": "no-store" } });
  } catch (err) {
    console.error("[admin/stats]", err);
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}

export const GET = instrument("admin/stats", handleGET);
