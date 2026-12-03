import { connection } from "next/server";

/**
 * The request's clock. Awaiting connection() marks the caller as dynamic, so
 * under cacheComponents the surrounding static shell is still prerendered and
 * only the Suspense hole that needs "now" renders per request.
 */
export async function requestNow(): Promise<number> {
  await connection();
  return Date.now();
}
