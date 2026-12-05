import { getCard, postAction, preflight } from "./_handlers";

export const maxDuration = 30;

/** Brace's Solana Action (Blink); see ./_handlers.ts. */
export async function GET(request: Request) {
  return getCard(request, new URL(request.url).searchParams.get("wallet"));
}

export async function POST(request: Request) {
  return postAction(request);
}

export function OPTIONS() {
  return preflight();
}
