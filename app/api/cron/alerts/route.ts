import { instrument } from "@/lib/stats/counters";
import { runMinute } from "@/lib/jobs/minute";
import { minuteDeps } from "@/lib/jobs/production";
import { authorized, cronSecrets, isLocalDev } from "@/lib/receipts/auth";

/**
 * Pre-event alerts (Vercel Cron, see vercel.json, and the GitHub Actions
 * backup). Runs the whole minute job, so the schedules already pointed here
 * also deliver Timeout restore links. Idempotent: each (event, lead) and each
 * restore is sent once however often this fires.
 */
export const maxDuration = 120;

async function handleGET(request: Request) {
  if (!authorized(request.headers.get("authorization"), cronSecrets(), isLocalDev())) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const report = await runMinute(await minuteDeps());
    console.log("[alerts] minute job", JSON.stringify(report));
    return Response.json({ ...report, report: "error" in report.alerts ? null : report.alerts }, { status: report.ok ? 200 : 500 });
  } catch (err) {
    console.error("[alerts] dispatch failed", err);
    return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export const GET = instrument("cron/alerts", handleGET);
