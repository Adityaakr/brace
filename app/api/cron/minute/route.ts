import { instrument } from "@/lib/stats/counters";
import { runMinute } from "@/lib/jobs/minute";
import { minuteDeps } from "@/lib/jobs/production";
import { authorized, cronSecrets, isLocalDev } from "@/lib/receipts/auth";
import { count } from "@/lib/stats/counters";
import { reconcileStats } from "@/lib/stats/reconcile";
import { readTradeConfig } from "@/lib/trade/config";
import { getDefaultDeps } from "@/lib/trade/server/build";

/**
 * The minute job (lib/jobs/minute.ts): alert rules and Timeout restore links,
 * plus the stats reconcile step (lib/stats/reconcile.ts: pending trades,
 * fills, event retention), which runs beside it and never fails the job.
 * Idempotent and free when nothing is due, so any scheduler can call it as
 * often as it likes: a per-minute pinger, Vercel Cron, or the GitHub Actions
 * backup. Auth: `Authorization: Bearer $CRON_SECRET`.
 */
export const maxDuration = 120;

async function handleGET(request: Request) {
  if (!authorized(request.headers.get("authorization"), cronSecrets(), isLocalDev())) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const [report, stats] = await Promise.all([
      runMinute(await minuteDeps()),
      reconcileStats({ rpc: getDefaultDeps().rpc, phoenixApiUrl: readTradeConfig().phoenixApiUrl }).catch((err: unknown) => ({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      })),
    ]);
    if (!("error" in report.alerts)) {
      const fired = Object.values(report.alerts.sent).reduce((a, b) => a + b, 0);
      if (fired) count("alerts", "fired", fired);
    }
    console.log("[minute]", JSON.stringify({ ...report, stats }));
    return Response.json({ ...report, stats }, { status: report.ok ? 200 : 500, headers: { "cache-control": "no-store" } });
  } catch (err) {
    console.error("[minute] failed", err);
    return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export const GET = instrument("cron/minute", handleGET);
