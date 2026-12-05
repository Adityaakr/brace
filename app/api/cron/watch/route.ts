import { authorized, isLocalDev } from "@/lib/receipts/auth";
import { RECEIPT_EVENTS } from "@/lib/receipts/events";
import { sendOpsAlert } from "@/lib/receipts/ops";
import { preflight } from "@/lib/receipts/preflight";
import { getStore } from "@/lib/receipts/store";
import { checkEvent, failing, watched } from "@/lib/receipts/watch";
import { readTradeConfig } from "@/lib/trade/config";
import { createRpc } from "@/lib/trade/server/rpc";

export const maxDuration = 60;

/**
 * GET /api/cron/watch[?event=<id>][&at=<iso>]
 * The receipts loop's watchdog: for each release around now, is the snapshot
 * stored, the commitment confirmed on Solana and the receipt settled by its
 * due time? Late or missed steps page ops (deduped) and make this answer 500
 * so the GitHub Actions run fails too. Also reports deployment readiness.
 * `at` (local dev only) checks as of another time.
 */
export async function GET(req: Request) {
  if (!authorized(req.headers.get("authorization"), [process.env.CRON_SECRET], isLocalDev())) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const url = new URL(req.url);
  const at = url.searchParams.get("at");
  const now = at && isLocalDev() ? Date.parse(at) : Date.now();
  const only = url.searchParams.get("event");
  const { rpcUrl } = readTradeConfig();
  const ready = await preflight(createRpc(rpcUrl), rpcUrl);
  let store;
  try {
    store = getStore();
  } catch (err) {
    return Response.json({ ok: false, preflight: ready, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
  const events = only ? RECEIPT_EVENTS.filter((e) => e.id === only) : watched(RECEIPT_EVENTS, now);
  const commitConfigured = ready.commit.configured;
  const checks = await Promise.all(events.map((e) => checkEvent(e, store, now, { commitConfigured })));
  const origin = process.env.BRACE_URL ?? url.origin;
  const alerts = [];
  for (const c of checks) {
    for (const s of failing(c)) {
      alerts.push(
        await sendOpsAlert(
          {
            key: `${c.eventId}/${s.step}`,
            title: `Brace receipts: ${s.step} ${s.state} for ${c.title}`,
            body: `${c.eventId}, release ${new Date(c.releaseAt).toISOString()}: ${s.detail}. Due ${new Date(s.due).toISOString()}.`,
            url: `${origin}/r/${c.eventId}`,
          },
          { store, now },
        ),
      );
    }
  }
  // A key that cannot pay for the next commitment is worth a page before the release, not after.
  const nextRelease = checks.find((c) => c.releaseAt > now);
  if (nextRelease && ready.commit.configured && !ready.ok && ready.problems.some((p) => p.startsWith("Commit key"))) {
    alerts.push(
      await sendOpsAlert(
        { key: `preflight/commit-key`, title: "Brace receipts: commit key not ready", body: ready.problems.filter((p) => p.startsWith("Commit key")).join(" ") },
        { store, now },
      ),
    );
  }
  const late = checks.some((c) => failing(c).length > 0);
  return Response.json(
    { ok: !late, at: new Date(now).toISOString(), preflight: ready, checks, alerts },
    { status: late ? 500 : 200, headers: { "cache-control": "no-store" } },
  );
}
