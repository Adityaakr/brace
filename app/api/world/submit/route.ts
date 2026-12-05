import type { NextRequest } from "next/server";
import { readJson, whoFrom } from "@/lib/markets/http-route";
import { gate } from "@/lib/markets/geo";
import { BadRequest } from "@/lib/markets/validate";
import { world } from "@/lib/world/client";
import { inspectWorldSigned } from "@/lib/world/land";
import { NO_STORE, parseWallet, worldErrorResponse } from "@/lib/world/route";

/**
 * POST /api/world/submit  body: { signed: base64, wallet }
 * Checks the wallet signed its own slot, re-checks the region gate, then
 * hands the transaction to World's Lander, which adds World's signature and
 * forwards it. Returns the signature; confirm with /api/world/confirm.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await readJson(req, 8_192)) as { signed?: unknown; wallet?: unknown };
    if (typeof body?.signed !== "string" || !/^[A-Za-z0-9+/=]{100,6000}$/.test(body.signed)) throw new BadRequest("signed must be a base64 transaction");
    const wallet = parseWallet(body.wallet);
    const w = world();
    const who = whoFrom(req);
    const g = gate({ venue: "world", venueState: !w.configured ? "disabled" : w.down ? "down" : "live", execution: "in-app", ...who });
    if (!g.allowed) return Response.json({ error: g.reasons[0], code: "blocked" }, { status: 403, headers: NO_STORE });
    const { signature: expected } = inspectWorldSigned(body.signed, wallet);
    const signature = await w.land(body.signed);
    return Response.json({ signature, expected }, { headers: NO_STORE });
  } catch (err) {
    return worldErrorResponse(err);
  }
}
