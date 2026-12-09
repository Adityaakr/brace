import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { errorResponse, NO_STORE, readJson, whoFrom } from "@/lib/markets/http-route";
import { quoteTickets } from "@/lib/markets/service";
import { parseQuoteRequest } from "@/lib/markets/validate";

/**
 * POST /api/markets/quote  body: QuoteRequest
 * Hedge / Floor / Touch / Window tickets sized from live depth, plus, per
 * venue, whether this user may buy there (IP country + attested residence).
 */
async function handlePOST(req: NextRequest) {
  try {
    const body = parseQuoteRequest(await readJson(req));
    const res = await quoteTickets(body, whoFrom(req));
    return Response.json(res, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err);
  }
}

export const POST = instrument("markets/quote", handlePOST);
