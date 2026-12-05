import type { NextRequest } from "next/server";
import { readJson, whoFrom } from "@/lib/markets/http-route";
import { gate } from "@/lib/markets/geo";
import { BadRequest } from "@/lib/markets/validate";
import { world, WorldError } from "@/lib/world/client";
import { inspectWorldSigned } from "@/lib/world/land";
import { NO_STORE, parseWallet, worldErrorResponse } from "@/lib/world/route";

/**
 * POST /api/world/submit  body: { signed: base64, wallet, token }
 * Relays only the order /api/world/order issued for this wallet (the token
 * binds the exact message), after verifying the wallet's signature and
 * re-checking the region gate. World's Lander adds World's signature and
 * forwards it. Returns the transaction id; confirm with /api/world/confirm.
 * When Lander answers with an error the id still comes back as `expected`,
 * so the client confirms it before offering to buy again.
 */
export async function POST(req: NextRequest) {
  let expected: string | null = null;
  try {
    const body = (await readJson(req, 8_192)) as { signed?: unknown; wallet?: unknown; token?: unknown };
    if (typeof body?.signed !== "string" || !/^[A-Za-z0-9+/=]{100,6000}$/.test(body.signed)) throw new BadRequest("signed must be a base64 transaction");
    if (typeof body.token !== "string" || body.token.length > 200) throw new BadRequest("token from /api/world/order is required");
    const wallet = parseWallet(body.wallet);
    if (!wallet) throw new BadRequest("wallet is required");
    const w = world();
    const who = whoFrom(req);
    const g = gate({ venue: "world", venueState: !w.configured ? "disabled" : w.down ? "down" : "live", execution: "in-app", ...who });
    if (!g.allowed) return Response.json({ error: g.reasons[0], code: "blocked" }, { status: 403, headers: NO_STORE });
    expected = (await inspectWorldSigned(body.signed, wallet, body.token)).signature;
    const signature = await w.land(body.signed);
    return Response.json({ signature, expected }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof WorldError && expected) {
      return Response.json({ error: err.message, code: err.code, expected }, { status: err.status, headers: NO_STORE });
    }
    return worldErrorResponse(err);
  }
}
