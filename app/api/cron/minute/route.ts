import { runMinute } from "@/lib/jobs/minute";
import { minuteDeps } from "@/lib/jobs/production";
import { authorized, cronSecrets, isLocalDev } from "@/lib/receipts/auth";

/**
 * The minute job (lib/jobs/minute.ts): alert rules and Timeout restore links.
 * Idempotent and free when nothing is due, so any scheduler can call it as
 * often as it likes: a per-minute pinger, Vercel Cron, or the GitHub Actions
 * backup. Auth: `Authorization: Bearer $CRON_SECRET`.
 */
export const maxDuration = 120;

export async function GET(request: Request) {
  if (!authorized(request.headers.get("authorization"), cronSecrets(), isLocalDev())) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const report = await runMinute(await minuteDeps());
    console.log("[minute]", JSON.stringify(report));
    return Response.json(report, { status: report.ok ? 200 : 500, headers: { "cache-control": "no-store" } });
  } catch (err) {
    console.error("[minute] failed", err);
    return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
