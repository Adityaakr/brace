import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { ATTEST_COOKIE, ATTEST_MAX_AGE_S, encodeAttestation } from "@/lib/markets/attest";
import { normCountry } from "@/lib/markets/geo";
import { errorResponse, NO_STORE, readJson, whoFrom } from "@/lib/markets/http-route";
import { gates } from "@/lib/markets/service";
import { BadRequest } from "@/lib/markets/validate";

/** GET: the caller's IP country, attested residence and per-venue gate. */
async function handleGET(req: NextRequest) {
  const who = whoFrom(req);
  return Response.json({ ...who, gate: gates(who) }, { headers: NO_STORE });
}

/**
 * POST { country: "DE", confirm: true }: the user states where they live and
 * that they are not a restricted person. Stored only in a signed cookie.
 */
async function handlePOST(req: NextRequest) {
  try {
    const body = (await readJson(req, 1024)) as { country?: unknown; confirm?: unknown };
    const country = normCountry(typeof body?.country === "string" ? body.country : null);
    if (!country) throw new BadRequest("country must be a two-letter ISO code");
    if (body.confirm !== true) throw new BadRequest("confirm must be true");
    const who = { ...whoFrom(req), attestedCountry: country };
    const res = Response.json({ ...who, gate: gates(who) }, { headers: NO_STORE });
    res.headers.append(
      "set-cookie",
      `${ATTEST_COOKIE}=${encodeAttestation({ country, at: Date.now() })}; Path=/; Max-Age=${ATTEST_MAX_AGE_S}; HttpOnly; SameSite=Lax${process.env.NODE_ENV === "production" ? "; Secure" : ""}`,
    );
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}

/** DELETE: forget the attestation. */
async function handleDELETE() {
  const res = Response.json({ ok: true }, { headers: NO_STORE });
  res.headers.append("set-cookie", `${ATTEST_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);
  return res;
}

export const GET = instrument("markets/attest", handleGET);
export const POST = instrument("markets/attest", handlePOST);
export const DELETE = instrument("markets/attest", handleDELETE);
