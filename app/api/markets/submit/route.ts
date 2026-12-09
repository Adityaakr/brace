import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { errorResponse, NO_STORE, readJson, whoFrom } from "@/lib/markets/http-route";
import { registry } from "@/lib/markets/registry";
import { gates } from "@/lib/markets/service";
import { BadRequest } from "@/lib/markets/validate";

/**
 * POST /api/markets/submit  body: { signed: base64 }
 * Forwards a user-signed World transaction to World's Lander (which needs our
 * API key and adds World's signature). Re-checks the gate.
 */
async function handlePOST(req: NextRequest) {
  try {
    const body = (await readJson(req, 8_192)) as { signed?: unknown };
    if (typeof body?.signed !== "string" || !/^[A-Za-z0-9+/=]{100,6000}$/.test(body.signed))
      throw new BadRequest("signed must be a base64 transaction");
    const g = gates(whoFrom(req)).world;
    if (!g.allowed) return Response.json({ error: g.reasons[0], code: "blocked" }, { status: 403, headers: NO_STORE });
    const signature = await registry().world.submit(body.signed);
    return Response.json({ signature }, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err);
  }
}

export const POST = instrument("markets/submit", handlePOST);
