import { instrument } from "@/lib/stats/counters";
import { getCard, postAction, preflight } from "./_handlers";

export const maxDuration = 30;

/** Brace's Solana Action (Blink); see ./_handlers.ts. */
async function handleGET(request: Request) {
  return getCard(request, new URL(request.url).searchParams.get("wallet"));
}

async function handlePOST(request: Request) {
  return postAction(request);
}

export function OPTIONS() {
  return preflight();
}

export const GET = instrument("actions/odds", handleGET);
export const POST = instrument("actions/odds", handlePOST);
