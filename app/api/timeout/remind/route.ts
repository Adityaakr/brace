import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { sendersFromEnv } from "@/lib/alerts/channels";
import { allow, siteUrl } from "@/lib/alerts/site";
import { restoreEvents } from "@/lib/jobs/production";
import { getStore } from "@/lib/receipts/store";
import { cancelReminder, confirmReminder, markRestored, parseRegister, readReminder, registerReminder, restoreUrl, RestoreInputError } from "@/lib/restore/service";

const NO_STORE = { "cache-control": "private, no-store" };

/**
 * POST /api/timeout/remind
 * After a Timeout cut lands: { wallet, symbol, subaccountIndex, side, originalSize, cutSize,
 * targetLeverage, slippageBps, eventId, offsetMin: 30|60|120, cutSignature,
 * channel: { kind: "rule", id, token } | { kind: "webpush", push } | { kind: "telegram" } | { kind: "email", email } }
 * Stores the reminder (one per cut) and returns the restore ticket's link; the
 * minute job sends the same link when the window closes.
 */
async function handlePOST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (!allow(`remind:${ip}`, 20)) return Response.json({ error: "Too many requests. Try again in a few minutes." }, { status: 429, headers: NO_STORE });
  try {
    const text = await req.text();
    if (text.length > 4096) throw new RestoreInputError("body too large");
    const input = parseRegister(JSON.parse(text || "{}"));
    const now = Date.now();
    const res = await registerReminder(input, { store: getStore(), events: await restoreEvents(now), senders: sendersFromEnv(), baseUrl: siteUrl(), now });
    return Response.json(res, { status: 201, headers: NO_STORE });
  } catch (err) {
    if (err instanceof RestoreInputError || err instanceof SyntaxError) return Response.json({ error: err.message }, { status: 400, headers: NO_STORE });
    console.error("[timeout] remind", err);
    return Response.json({ error: "Could not save the restore reminder. Your cut stands; restore from the ticket when the window closes." }, { status: 500, headers: NO_STORE });
  }
}

/**
 * GET /api/timeout/remind?id=&t=&do=confirm|cancel   (links in the emails)
 * PUT /api/timeout/remind?id=&t=  { signature }       (the restore ticket, once signed)
 */
async function handleGET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const id = q.get("id") ?? "";
  const t = q.get("t") ?? "";
  const store = getStore();
  if (q.get("do") === "confirm") {
    const r = await confirmReminder(store, id, t);
    if (!r) return Response.redirect(`${siteUrl()}/?restore=invalid`, 303);
    return Response.redirect(`${restoreUrl(siteUrl(), r)}&confirmed=1`, 303);
  }
  if (q.get("do") === "cancel") {
    const ok = await cancelReminder(store, id, t);
    const r = ok ? await readReminder(store, id) : null;
    return Response.redirect(r ? `${restoreUrl(siteUrl(), r)}&cancelled=1` : `${siteUrl()}/?restore=invalid`, 303);
  }
  return Response.json({ error: "do must be confirm or cancel" }, { status: 400, headers: NO_STORE });
}

async function handlePUT(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const body = (await req.json().catch(() => null)) as { signature?: unknown } | null;
  const ok = typeof body?.signature === "string" && (await markRestored(getStore(), q.get("id") ?? "", q.get("t") ?? "", body.signature));
  return Response.json({ ok }, { status: ok ? 200 : 400, headers: NO_STORE });
}

export const POST = instrument("timeout/remind", handlePOST);
export const GET = instrument("timeout/remind", handleGET);
export const PUT = instrument("timeout/remind", handlePUT);
