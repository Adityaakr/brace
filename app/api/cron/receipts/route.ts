import { instrument } from "@/lib/stats/counters";
import { authorized, cronSecrets, isLocalDev } from "@/lib/receipts/auth";
import { productionDeps } from "@/lib/receipts/deps";
import { tick } from "@/lib/receipts/tick";

/**
 * Vercel Cron (and the GitHub Actions backup schedule) call this. It runs the
 * idempotent loop tick: snapshot before a release, receipt after the window.
 * A full exchange snapshot takes ~70-120 s because Phoenix allows ~1.5
 * requests/s per IP; see docs/PERF.md.
 */
export const maxDuration = 300;

async function handleGET(request: Request) {
  if (!authorized(request.headers.get("authorization"), cronSecrets(), isLocalDev())) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const started = Date.now();
  try {
    const actions = await tick(started, productionDeps());
    const failed = actions.some((a) => a.action === "error");
    return Response.json({ ok: !failed, at: new Date(started).toISOString(), ms: Date.now() - started, actions }, { status: failed ? 500 : 200 });
  } catch (err) {
    return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export const GET = instrument("cron/receipts", handleGET);
