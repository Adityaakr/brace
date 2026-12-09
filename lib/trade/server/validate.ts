import type { BuildRequest, CancelRef } from "../types";

const SYMBOL = /^[A-Za-z0-9_-]{1,24}$/;

const PLAYS: ReadonlySet<string> = new Set(["timeout", "shield", "hedge", "floor"]);

/** Shape-check an untrusted JSON body into a BuildRequest, or return an error string. */
export function parseBuildRequest(body: unknown): BuildRequest | string {
  const out = parseShape(body);
  if (typeof out === "string") return out;
  const play = (body as Record<string, unknown>).play;
  if (play === undefined || play === null) return out;
  if (typeof play !== "string" || !PLAYS.has(play)) return "play must be timeout, shield, hedge or floor.";
  return { ...out, play: play as NonNullable<BuildRequest["play"]> };
}

function parseShape(body: unknown): BuildRequest | string {
  if (!body || typeof body !== "object") return "Expected a JSON object.";
  const b = body as Record<string, unknown>;
  const str = (k: string) => (typeof b[k] === "string" ? (b[k] as string) : null);
  const num = (k: string) => (typeof b[k] === "number" && Number.isFinite(b[k]) ? (b[k] as number) : null);
  /** Optional positive price: absent/null → null; anything else must be a finite number. */
  const optPrice = (k: string): number | null | string => {
    if (b[k] === undefined || b[k] === null) return null;
    const v = num(k);
    return v !== null && v > 0 ? v : `${k} must be a positive number.`;
  };
  const authority = str("authority");
  if (!authority) return "authority is required.";
  const symbol = str("symbol");
  const symbolOk = !!symbol && SYMBOL.test(symbol);

  switch (b.action) {
    case "order": {
      const side = b.side;
      const size = num("size");
      const subaccountIndex = num("subaccountIndex");
      const slippageBps = num("slippageBps");
      if (!symbolOk) return "symbol is required.";
      if (side !== "buy" && side !== "sell") return "side must be buy or sell.";
      if (size === null) return "size is required.";
      if (subaccountIndex === null) return "subaccountIndex is required.";
      if (slippageBps === null) return "slippageBps is required.";
      if (typeof b.reduceOnly !== "boolean") return "reduceOnly must be true or false.";
      const orderType = b.orderType ?? "market";
      if (orderType !== "market" && orderType !== "limit") return "orderType must be market or limit.";
      const out: BuildRequest = { action: "order", authority, symbol: symbol!, side, size, subaccountIndex, slippageBps, reduceOnly: b.reduceOnly };
      if (orderType === "limit") {
        const price = num("price");
        if (price === null || price <= 0) return "price is required for a limit order.";
        out.orderType = "limit";
        out.price = price;
        if (b.postOnly !== undefined && typeof b.postOnly !== "boolean") return "postOnly must be true or false.";
        out.postOnly = b.postOnly === true;
      }
      if (b.isolatedCollateral !== undefined) {
        const c = num("isolatedCollateral");
        if (c === null || c <= 0) return "isolatedCollateral must be a positive number.";
        out.isolatedCollateral = c;
      }
      const tp = optPrice("takeProfit");
      const sl = optPrice("stopLoss");
      if (typeof tp === "string") return tp;
      if (typeof sl === "string") return sl;
      if (tp !== null) out.takeProfit = tp;
      if (sl !== null) out.stopLoss = sl;
      return out;
    }
    case "transfer": {
      const fromSubaccount = num("fromSubaccount");
      const toSubaccount = num("toSubaccount");
      const amount = num("amount");
      if (fromSubaccount === null || toSubaccount === null) return "fromSubaccount and toSubaccount are required.";
      if (amount === null) return "amount is required.";
      return { action: "transfer", authority, fromSubaccount, toSubaccount, amount };
    }
    case "cancel": {
      const subaccountIndex = num("subaccountIndex");
      if (!symbolOk) return "symbol is required.";
      if (subaccountIndex === null) return "subaccountIndex is required.";
      if (b.orders === "all") return { action: "cancel", authority, symbol: symbol!, subaccountIndex, orders: "all" };
      if (!Array.isArray(b.orders)) return "orders must be a list or \"all\".";
      const orders: CancelRef[] = [];
      for (const o of b.orders as unknown[]) {
        const r = o as Record<string, unknown> | null;
        if (!r || typeof r.priceInTicks !== "string" || typeof r.orderSequenceNumber !== "string") {
          return "each order needs priceInTicks and orderSequenceNumber strings.";
        }
        orders.push({ priceInTicks: r.priceInTicks, orderSequenceNumber: r.orderSequenceNumber });
      }
      return { action: "cancel", authority, symbol: symbol!, subaccountIndex, orders };
    }
    case "tpsl": {
      const subaccountIndex = num("subaccountIndex");
      if (!symbolOk) return "symbol is required.";
      if (subaccountIndex === null) return "subaccountIndex is required.";
      if (b.positionSide !== "long" && b.positionSide !== "short") return "positionSide must be long or short.";
      const tp = optPrice("takeProfit");
      const sl = optPrice("stopLoss");
      if (typeof tp === "string") return tp;
      if (typeof sl === "string") return sl;
      if (tp === null && sl === null) return "Set takeProfit or stopLoss.";
      return { action: "tpsl", authority, symbol: symbol!, subaccountIndex, positionSide: b.positionSide, takeProfit: tp, stopLoss: sl };
    }
    case "deposit":
    case "withdraw": {
      const amount = num("amount");
      if (amount === null || amount <= 0) return "amount must be a positive number.";
      return { action: b.action, authority, amount };
    }
    case "activate":
      return { action: "activate", authority };
  }
  return "action must be order, transfer, cancel, tpsl, deposit, withdraw or activate.";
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
