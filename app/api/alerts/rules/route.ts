import { instrument } from "@/lib/stats/counters";
import { AlertInputError, parseRulePatch, readRules, updateRule } from "@/lib/alerts/service";
import { allow } from "@/lib/alerts/site";
import { getStore } from "@/lib/receipts/store";

const NO_STORE = { "cache-control": "private, no-store" };

async function body(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > 8192) throw new AlertInputError("body too large");
  const o = JSON.parse(text || "{}") as unknown;
  if (!o || typeof o !== "object") throw new AlertInputError("Send a JSON object.");
  return o as Record<string, unknown>;
}

const ipOf = (req: Request) => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";

/**
 * POST /api/alerts/rules  { refs: [{ id, token }] }
 * The rules this device holds capabilities for (saved when each was created),
 * as the owner sees them: channel, a masked address, the line and its basis,
 * lead times, events, paused. POST so tokens never sit in URLs or logs.
 */
async function handlePOST(req: Request) {
  if (!allow(`rules:${ipOf(req)}`, 120)) return Response.json({ error: "Too many requests." }, { status: 429, headers: NO_STORE });
  try {
    const o = await body(req);
    const refs = Array.isArray(o.refs) ? o.refs : [];
    const clean = refs.flatMap((r) => {
      const x = r as Record<string, unknown>;
      return typeof x?.id === "string" && typeof x?.token === "string" ? [{ id: x.id, token: x.token }] : [];
    });
    return Response.json({ rules: await readRules(getStore(), clean) }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof AlertInputError || err instanceof SyntaxError) return Response.json({ error: err.message }, { status: 400, headers: NO_STORE });
    console.error("[alerts] rules", err);
    return Response.json({ error: "Could not read your alert rules." }, { status: 500, headers: NO_STORE });
  }
}

/**
 * PATCH /api/alerts/rules  { id, token, patch: { minOdds?, basis?, leads?, kinds?, events?, paused? } }
 * Edit one rule; the channel and wallet never change (make a new rule for that).
 */
async function handlePATCH(req: Request) {
  if (!allow(`rules-edit:${ipOf(req)}`, 60)) return Response.json({ error: "Too many requests." }, { status: 429, headers: NO_STORE });
  try {
    const o = await body(req);
    if (typeof o.id !== "string" || typeof o.token !== "string") throw new AlertInputError("id and token are required");
    const rule = await updateRule(getStore(), o.id, o.token, parseRulePatch(o.patch));
    if (!rule) return Response.json({ error: "That rule no longer exists on this device's link." }, { status: 404, headers: NO_STORE });
    return Response.json({ rule }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof AlertInputError || err instanceof SyntaxError) return Response.json({ error: err.message }, { status: 400, headers: NO_STORE });
    console.error("[alerts] rule edit", err);
    return Response.json({ error: "Could not save the change." }, { status: 500, headers: NO_STORE });
  }
}

export const POST = instrument("alerts/rules", handlePOST);
export const PATCH = instrument("alerts/rules", handlePATCH);
