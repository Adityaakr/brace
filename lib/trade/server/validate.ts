import type { BuildRequest } from "../types";

/** Shape-check an untrusted JSON body into a BuildRequest, or return an error string. */
export function parseBuildRequest(body: unknown): BuildRequest | string {
  if (!body || typeof body !== "object") return "Expected a JSON object.";
  const b = body as Record<string, unknown>;
  const str = (k: string) => (typeof b[k] === "string" ? (b[k] as string) : null);
  const num = (k: string) => (typeof b[k] === "number" && Number.isFinite(b[k]) ? (b[k] as number) : null);
  const authority = str("authority");
  if (!authority) return "authority is required.";
  if (b.action === "order") {
    const symbol = str("symbol");
    const side = b.side;
    const size = num("size");
    const subaccountIndex = num("subaccountIndex");
    const slippageBps = num("slippageBps");
    if (!symbol || symbol.length > 24) return "symbol is required.";
    if (side !== "buy" && side !== "sell") return "side must be buy or sell.";
    if (size === null) return "size is required.";
    if (subaccountIndex === null) return "subaccountIndex is required.";
    if (slippageBps === null) return "slippageBps is required.";
    if (typeof b.reduceOnly !== "boolean") return "reduceOnly must be true or false.";
    return { action: "order", authority, symbol, side, size, subaccountIndex, slippageBps, reduceOnly: b.reduceOnly };
  }
  if (b.action === "transfer") {
    const fromSubaccount = num("fromSubaccount");
    const toSubaccount = num("toSubaccount");
    const amount = num("amount");
    if (fromSubaccount === null || toSubaccount === null) return "fromSubaccount and toSubaccount are required.";
    if (amount === null) return "amount is required.";
    return { action: "transfer", authority, fromSubaccount, toSubaccount, amount };
  }
  return "action must be order or transfer.";
}

/** Fixed-window per-key limiter; in-memory, per server instance. Good enough to stop a runaway client. */
export function rateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (key: string, now = Date.now()): boolean => {
    const h = hits.get(key);
    if (!h || now >= h.reset) {
      hits.set(key, { n: 1, reset: now + windowMs });
      if (hits.size > 10_000) hits.delete(hits.keys().next().value as string);
      return true;
    }
    h.n++;
    return h.n <= limit;
  };
}

export function clientKey(headers: Headers): string {
  return headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "anon";
}
