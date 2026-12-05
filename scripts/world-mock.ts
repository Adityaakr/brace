/**
 * A local stand-in for World's three hosts, serving the documented shapes
 * from lib/world/__fixtures__/world.ts. For screenshots, e2e and demos while
 * Brace's World key is pending. It never touches World or Solana: /order
 * returns a clearly fake transaction and the Lander refuses everything.
 *
 *   pnpm world:mock            # http://localhost:4599
 *   WORLD_API_KEY=mock WORLD_API_URL=http://localhost:4599 \
 *   WORLD_QUOTE_URL=http://localhost:4599 WORLD_LANDER_URL=http://localhost:4599/lander pnpm start
 */
import { createServer } from "node:http";
import { FED_EVENT, HISTORY, ORDER, ORDERBOOK, POSITIONS, SOL_ROUNDS } from "../lib/world/__fixtures__/world";

const port = Number(process.env.PORT ?? 4599);
const FED_ASK = new Map<string, number>(
  FED_EVENT.markets.flatMap((m) => {
    const acc = Object.values(m.accounts)[0];
    return [
      [acc.yesMint, Number(m.yesAsk)],
      [acc.noMint, Number(m.noAsk ?? 0.99)],
    ] as [string, number][];
  }),
);

createServer((req, res) => {
  const u = new URL(req.url ?? "/", `http://localhost:${port}`);
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (!req.headers["x-api-key"]) return send(401, { code: "unauthorized", msg: "missing x-api-key" });
  const p = u.pathname;
  if (p.startsWith("/api/v1/event/") && p.endsWith("/percentage-history")) return send(200, HISTORY);
  if (p.startsWith("/api/v1/event/")) return send(200, FED_EVENT);
  if (p === "/api/v1/events") {
    // Rounds around now and around judging week's releases (Fed, CPI, PPI), each with a unique ticker.
    const ats = [Date.now(), Date.UTC(2026, 11, 8, 13, 30), Date.UTC(2026, 11, 9, 19, 0), Date.UTC(2026, 11, 10, 13, 30), Date.UTC(2026, 11, 15, 13, 30)];
    const events = ats.flatMap((at, i) =>
      SOL_ROUNDS(at).events.map((e) => ({ ...e, ticker: `${e.ticker}-${i}`, markets: e.markets.map((m) => ({ ...m, ticker: `${m.ticker}-${i}`, eventTicker: `${e.ticker}-${i}` })) })),
    );
    return send(200, { events });
  }
  if (p.endsWith("/orderbook")) return send(200, ORDERBOOK(p.includes("WXSOL") ? 400 : 4000, p.includes("WXSOL") ? 0.5 : 0.022));
  if (p === "/api/v1/positions") return send(200, POSITIONS);
  if (p === "/order") {
    const spend = Number(u.searchParams.get("amount") ?? 0) / 1e6;
    // Fed brackets fill at their fixture ask; anything else is an Up/Down round at 51¢.
    const price = FED_ASK.get(u.searchParams.get("outputMint") ?? "") ?? 0.51;
    // Jitter the price a little so the ticket's 5 s re-quote is visible.
    const jitter = 1 + (Math.random() - 0.5) * 0.04;
    return send(200, ORDER(spend, Math.floor((spend / (price * jitter)) * 100) / 100, u.searchParams.get("userPublicKey") ? "MOCK-NOT-A-TRANSACTION" : null));
  }
  if (p === "/lander") return send(200, { jsonrpc: "2.0", id: 1, error: { code: -32000, message: "mock Lander: nothing is ever sent" } });
  send(404, { code: "not_found", msg: p });
}).listen(port, () => console.log(`mock World on http://localhost:${port} (fixtures only; never sends anything)`));
