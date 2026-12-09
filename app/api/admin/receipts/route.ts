import { instrument } from "@/lib/stats/counters";
import { authorized, isLocalDev } from "@/lib/receipts/auth";
import { productionDeps, receiptEvent } from "@/lib/receipts/deps";
import { tick } from "@/lib/receipts/tick";

/**
 * Manual trigger for the calibration loop.
 *
 *   curl -X POST -H "Authorization: Bearer $BRACE_ADMIN_TOKEN" \
 *     -d '{"eventId":"jobs-2026-12-04","forceSnapshot":true}' https://<host>/api/admin/receipts
 *
 * forceSnapshot re-quotes the book now (refused once the window has opened);
 * forceReceipt re-settles an existing receipt.
 */
export const maxDuration = 300;

async function handlePOST(request: Request) {
  if (!authorized(request.headers.get("authorization"), [process.env.BRACE_ADMIN_TOKEN, process.env.CRON_SECRET], isLocalDev())) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  let body: { eventId?: string; forceSnapshot?: boolean; forceReceipt?: boolean } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    // empty body: plain tick
  }
  if (body.eventId && !receiptEvent(body.eventId)) {
    return Response.json({ error: `unknown event ${body.eventId}` }, { status: 400 });
  }
  const started = Date.now();
  try {
    const actions = await tick(started, productionDeps(), {
      eventId: body.eventId,
      forceSnapshot: body.forceSnapshot === true,
      forceReceipt: body.forceReceipt === true,
    });
    return Response.json({ ok: !actions.some((a) => a.action === "error"), ms: Date.now() - started, actions });
  } catch (err) {
    return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export const POST = instrument("admin/receipts", handlePOST);
