import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { readJson, whoFrom } from "@/lib/markets/http-route";
import { world } from "@/lib/world/client";
import { worldCover } from "@/lib/world/cover";
import { NO_STORE, parseCoverRequest, worldErrorResponse } from "@/lib/world/route";

/**
 * POST /api/world/quote  body: { kind: "hedge"|"floor", eventId, side, payoutUsd, symbol?, market?, slippageBps? }
 * A World Hedge (the Fed bracket that hurts the position) or Floor (the
 * hourly Down round over the release), sized to pay the margin at risk and
 * priced on World's Order API. No wallet, no transaction: the ticket calls
 * this every 5 s and shows the quote's age.
 */
async function handlePOST(req: NextRequest) {
  try {
    const body = parseCoverRequest(await readJson(req, 4_096), { wallet: false });
    const res = await worldCover(body, whoFrom(req), world());
    return Response.json(res, { headers: NO_STORE });
  } catch (err) {
    return worldErrorResponse(err);
  }
}

export const POST = instrument("world/quote", handlePOST);
