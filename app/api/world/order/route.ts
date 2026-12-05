import type { NextRequest } from "next/server";
import { readJson, whoFrom } from "@/lib/markets/http-route";
import { BadRequest } from "@/lib/markets/validate";
import { world } from "@/lib/world/client";
import { worldCover } from "@/lib/world/cover";
import { NO_STORE, parseCoverRequest, worldErrorResponse } from "@/lib/world/route";

/**
 * POST /api/world/order  body: the quote request plus { wallet, accepted: { payUsd, getUsd } }
 * Re-quotes on the server with the user's wallet, re-checks the region gate,
 * refuses if World now pays fewer contracts than the trader accepted (past
 * the slippage), and returns the unsigned transaction for the wallet.
 */
export async function POST(req: NextRequest) {
  try {
    const raw = (await readJson(req, 4_096)) as Record<string, unknown>;
    const body = parseCoverRequest(raw, { wallet: true });
    const acc = (raw.accepted ?? {}) as Record<string, unknown>;
    const acceptedGet = Number(acc.getUsd);
    if (!Number.isFinite(acceptedGet) || acceptedGet <= 0) throw new BadRequest("accepted.getUsd is required");
    const res = await worldCover(body, whoFrom(req), world());
    if (res.state !== "ok") return Response.json(res, { status: res.state === "restricted" ? 403 : 409, headers: NO_STORE });
    if (!res.executable) return Response.json({ ...res, transaction: null, error: res.blockedReason, code: "blocked" }, { status: 403, headers: NO_STORE });
    const floor = acceptedGet * (1 - (body.slippageBps ?? 100) / 10_000) - 0.01;
    if (res.getUsd < floor) {
      return Response.json(
        { ...res, transaction: null, error: `World's price moved: $${res.payUsd.toFixed(2)} now buys $${res.getUsd.toFixed(2)}, not $${acceptedGet.toFixed(2)}.`, code: "moved" },
        { status: 409, headers: NO_STORE },
      );
    }
    if (!res.transaction) return Response.json({ ...res, error: "World returned no transaction to sign.", code: "venue" }, { status: 502, headers: NO_STORE });
    return Response.json(res, { headers: NO_STORE });
  } catch (err) {
    return worldErrorResponse(err);
  }
}
