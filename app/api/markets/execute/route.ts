import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { errorResponse, NO_STORE, readJson, whoFrom } from "@/lib/markets/http-route";
import { prepareExecute } from "@/lib/markets/service";
import { parseExecuteRequest } from "@/lib/markets/validate";

/**
 * POST /api/markets/execute  body: { quote, ticketId, quotedCost, wallet?, slippageBps? }
 * Re-quotes server-side, enforces the jurisdiction gate and the price
 * tolerance, then returns the plan: a venue deep link ("external") or
 * unsigned transactions for the user's wallet ("sign").
 */
async function handlePOST(req: NextRequest) {
  try {
    const body = parseExecuteRequest(await readJson(req));
    const res = await prepareExecute(body, whoFrom(req));
    return Response.json(res, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err);
  }
}

export const POST = instrument("markets/execute", handlePOST);
