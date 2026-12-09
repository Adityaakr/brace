import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { readJson, whoFrom } from "@/lib/markets/http-route";
import { gate } from "@/lib/markets/geo";
import { BadRequest } from "@/lib/markets/validate";
import { readTradeConfig } from "@/lib/trade/config";
import { decodeLookupTables } from "@/lib/trade/server/guard";
import { createRpc, type RpcClient } from "@/lib/trade/server/rpc";
import { world, WorldError } from "@/lib/world/client";
import { inspectWorldSigned } from "@/lib/world/land";
import { NO_STORE, parseWallet, worldErrorResponse } from "@/lib/world/route";
import { noteSignature } from "@/lib/stats/usage";
import { afterResponse, logLandedWorld } from "@/lib/stats/relay";
import { count } from "@/lib/stats/counters";

let rpc: RpcClient | null = null;
const solana = () => (rpc ??= createRpc(readTradeConfig().rpcUrl));
const B64 = /^[A-Za-z0-9+/=]{100,6000}$/;

/**
 * POST /api/world/submit  body: { signed: base64, wallet, token, order?: base64 }
 * Relays only the order /api/world/order issued for this wallet (the token
 * binds its message), after verifying the wallet's signature and
 * re-checking the region gate. Wallets change a transaction when they sign
 * (Phantom adds Lighthouse guard checks, some set their own priority fee):
 * with `order`, the unsigned order as issued, a signed message that is that
 * order plus only those additions is relayed too (`walletChangesFrom`).
 * World's Lander adds World's signature and forwards it. Returns the transaction id; confirm with /api/world/confirm.
 * Any error once the relay has started (Lander's 4xx or 5xx, a timeout on
 * a retry) answers `send-unknown` with the id as `expected` when it is known:
 * the bytes may have reached Lander, so the client confirms before offering
 * to buy again. Only refusals made before the relay use other codes.
 */
async function handlePOST(req: NextRequest) {
  let expected: string | null = null;
  let relaying = false;
  let changed: string[] = [];
  try {
    const body = (await readJson(req, 16_384)) as { signed?: unknown; wallet?: unknown; token?: unknown; order?: unknown; record?: unknown };
    if (typeof body?.signed !== "string" || !B64.test(body.signed)) throw new BadRequest("signed must be a base64 transaction");
    if (typeof body.token !== "string" || body.token.length > 200) throw new BadRequest("token from /api/world/order is required");
    if (body.order !== undefined && body.order !== null && (typeof body.order !== "string" || !B64.test(body.order))) throw new BadRequest("order must be the base64 transaction /api/world/order returned");
    const wallet = parseWallet(body.wallet);
    if (!wallet) throw new BadRequest("wallet is required");
    const w = world();
    const who = whoFrom(req);
    const g = gate({ venue: "world", venueState: !w.configured ? "disabled" : w.down ? "down" : "live", execution: "in-app", ...who });
    if (!g.allowed) return Response.json({ error: g.reasons[0], code: "blocked" }, { status: 403, headers: NO_STORE });
    const checked = await inspectWorldSigned(body.signed, wallet, body.token, {
      order: typeof body.order === "string" ? body.order : null,
      loadTables: async (tables) => {
        const r = await solana().call<{ value: Array<{ owner: string; data: [string, string] } | null> }>("getMultipleAccounts", [tables, { encoding: "base64" }], undefined, {
          retries: 1,
          timeoutMs: 5_000,
        });
        return decodeLookupTables(tables, r.value);
      },
    });
    expected = checked.signature;
    changed = checked.walletChanges;
    if (changed.length) console.info("[world submit] wallet added", changed.join(", "));
    // A newer blockhash lives about 150 blocks from now: an upper bound, so the buy is never called expired early.
    let lastValidBlockHeight: number | null | undefined;
    if (checked.blockhashChanged) {
      lastValidBlockHeight = await solana()
        .call<number>("getBlockHeight", [{ commitment: "confirmed" }], undefined, { retries: 1, timeoutMs: 5_000 })
        .then((h) => h + 150)
        .catch(() => null);
    }
    relaying = true;
    const signature = await w.land(body.signed);
    noteSignature("world", signature);
    count("relay", "world landed");
    const token = body.token;
    afterResponse(async () => {
      const r = await logLandedWorld({ tag: body.record, signature, wallet, orderToken: token });
      if (!r.logged && body.record !== undefined) console.warn("[world submit] trade not logged:", r.reason);
    });
    return Response.json({ signature, expected, ...(lastValidBlockHeight !== undefined ? { lastValidBlockHeight } : {}) }, { headers: NO_STORE });
  } catch (err) {
    if (relaying) {
      const message = err instanceof WorldError ? err.message : "World's Lander did not answer.";
      const status = err instanceof WorldError && err.status >= 400 ? err.status : 502;
      if (!(err instanceof WorldError)) console.error("[world submit]", err);
      // Whether Lander co-signs an order a wallet changed is not documented: log its answer when it refuses one.
      else if (changed.length) console.warn("[world submit] Lander refused an order the wallet changed", changed.join(", "), err.message);
      return Response.json({ error: message, code: "send-unknown", upstream: err instanceof WorldError ? err.code : null, expected }, { status, headers: NO_STORE });
    }
    return worldErrorResponse(err);
  }
}

export const POST = instrument("world/submit", handlePOST);
