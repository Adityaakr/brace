import { safeDecode } from "../../../../../_lib/blink";
import { getCard, preflight } from "../../_handlers";

export const maxDuration = 30;

/** GET /api/actions/odds/w/<wallet>: one wallet's card; what actions.json maps /w/<wallet> to. */
export async function GET(request: Request, ctx: { params: Promise<{ wallet: string }> }) {
  return getCard(request, safeDecode((await ctx.params).wallet));
}

export function OPTIONS() {
  return preflight();
}
