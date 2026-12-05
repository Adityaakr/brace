import { ACTION_HEADERS, ACTIONS_JSON } from "../_lib/blink";

/** /actions.json: where Blink clients find Brace's Solana Actions (spec: CORS on, any origin). */
export function GET() {
  return Response.json(ACTIONS_JSON, { headers: { ...ACTION_HEADERS, "cache-control": "public, max-age=3600" } });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: ACTION_HEADERS });
}
