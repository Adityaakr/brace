/**
 * Shared bits for the markets route handlers: who is asking (IP country +
 * attested residence) and uniform JSON error responses.
 */
import { unstable_rethrow } from "next/navigation";
import { AttestConfigError, decodeAttestation, ATTEST_COOKIE } from "./attest";
import { ipCountryFrom, normCountry } from "./geo";
import { UpstreamError } from "./http";
import { ExecuteError, type Who } from "./service";
import { BadRequest } from "./validate";

interface ReqLike {
  headers: Pick<Headers, "get">;
  cookies: { get(name: string): { value: string } | undefined };
}

export function whoFrom(req: ReqLike): Who {
  let ipCountry = ipCountryFrom(req.headers);
  // Local development has no geo headers; allow an explicit override outside production.
  if (!ipCountry && process.env.VERCEL_ENV !== "production") ipCountry = normCountry(process.env.BRACE_DEV_COUNTRY);
  const att = decodeAttestation(req.cookies.get(ATTEST_COOKIE)?.value);
  return { ipCountry, attestedCountry: att?.country ?? null };
}

export const NO_STORE = { "cache-control": "private, no-store" };

export function errorResponse(err: unknown): Response {
  // Let Next.js's own control-flow errors (prerender bailout, notFound) through.
  unstable_rethrow(err);
  if (err instanceof BadRequest) return Response.json({ error: err.message, code: "bad-request" }, { status: 400, headers: NO_STORE });
  if (err instanceof ExecuteError)
    return Response.json({ error: err.message, code: err.code, ticket: err.ticket ?? null }, { status: err.status, headers: NO_STORE });
  if (err instanceof UpstreamError)
    return Response.json(
      { error: `A market data source is not answering (${err.host}). Try again in a moment.`, code: "upstream" },
      { status: 503, headers: { ...NO_STORE, "retry-after": "5" } },
    );
  if (err instanceof AttestConfigError) {
    console.error("[markets]", err.message);
    return Response.json(
      { error: "Buying is switched off on this deployment: its residence check is not configured. Odds and quotes still work.", code: "not-configured" },
      { status: 503, headers: NO_STORE },
    );
  }
  console.error("[markets]", err);
  return Response.json({ error: "Something went wrong.", code: "internal" }, { status: 500, headers: NO_STORE });
}

export async function readJson(req: Request, maxBytes = 16_384): Promise<unknown> {
  const text = await req.text();
  if (text.length > maxBytes) throw new BadRequest("body too large");
  try {
    return JSON.parse(text);
  } catch {
    throw new BadRequest("body must be JSON");
  }
}
