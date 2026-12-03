/**
 * Record/replay for the trade build path's two upstreams, so the whole
 * build → compile → simulate path runs offline in `pnpm test`.
 *
 *  - Phoenix REST: a local HTTP proxy. "record" forwards to the live API
 *    (backing off on 429) and writes each response to `<dir>/phoenix/*.json`;
 *    "replay" serves only from those files and 404s anything unrecorded.
 *  - Solana RPC: an RpcClient wrapper. "record" logs each call's result in
 *    order; "replay" returns them by method in the same order.
 *
 * Re-record with: BRACE_RECORD=1 pnpm exec vitest run lib/trade/server/build.fixture.test.ts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { CallOptions, RpcClient, RpcMetrics } from "../server/rpc";

export type Mode = "record" | "replay";

const fileFor = (dir: string, path: string) =>
  join(dir, "phoenix", `${path.replace(/^\//, "").replace(/[^A-Za-z0-9._-]+/g, "_") || "root"}.json`);

export async function phoenixProxy(opts: { dir: string; mode: Mode; upstream?: string }): Promise<{ url: string; close: () => Promise<void> }> {
  const upstream = opts.upstream ?? "https://perp-api.phoenix.trade";
  mkdirSync(join(opts.dir, "phoenix"), { recursive: true });
  const server: Server = createServer(async (req, res) => {
    const path = req.url ?? "/";
    const file = fileFor(opts.dir, path);
    try {
      if (opts.mode === "replay") {
        if (!existsSync(file)) {
          res.writeHead(404, { "content-type": "application/json" }).end(`{"error":"unrecorded ${path}"}`);
          return;
        }
        res.writeHead(200, { "content-type": "application/json" }).end(readFileSync(file));
        return;
      }
      let r = await fetch(upstream + path, { headers: { accept: "application/json" } });
      for (let i = 0; r.status === 429 && i < 8; i++) {
        await new Promise((ok) => setTimeout(ok, 3_000 * (i + 1)));
        r = await fetch(upstream + path, { headers: { accept: "application/json" } });
      }
      const body = await r.text();
      if (r.ok) writeFileSync(file, body);
      res.writeHead(r.status, { "content-type": "application/json" }).end(body);
    } catch (e) {
      res.writeHead(502).end(String(e));
    }
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise((ok) => server.close(() => ok())) };
}

interface RpcLog {
  calls: { method: string; result?: unknown; error?: string }[];
}

/** Wrap (record) or stand in for (replay) an RpcClient's raw calls. */
export function rpcRecorder(opts: { file: string; mode: Mode; live?: RpcClient }): RpcClient & { save: () => void } {
  const log: RpcLog = opts.mode === "replay" ? (JSON.parse(readFileSync(opts.file, "utf8")) as RpcLog) : { calls: [] };
  const cursor = new Map<string, number>();
  async function call<T>(method: string, params: unknown[], metrics?: RpcMetrics, o?: CallOptions): Promise<T> {
    if (metrics) metrics.calls++;
    if (opts.mode === "record") {
      try {
        const result = await opts.live!.call<T>(method, params, undefined, o);
        log.calls.push({ method, result });
        return result;
      } catch (e) {
        log.calls.push({ method, error: e instanceof Error ? e.message : String(e) });
        throw e;
      }
    }
    const seen = cursor.get(method) ?? 0;
    const hits = log.calls.filter((c) => c.method === method);
    const hit = hits[Math.min(seen, hits.length - 1)];
    cursor.set(method, seen + 1);
    if (!hit) throw new Error(`unrecorded RPC ${method}`);
    if (hit.error) throw new Error(hit.error);
    return hit.result as T;
  }
  return {
    call,
    // Route the memoized helpers through `call` so they are recorded too.
    async latestBlockhash(metrics) {
      const r = await call<{ value: { blockhash: string; lastValidBlockHeight: number } }>("getLatestBlockhash", [{ commitment: "confirmed" }], metrics);
      return { blockhash: r.value.blockhash, lastValidBlockHeight: BigInt(r.value.lastValidBlockHeight) };
    },
    async priorityFee(accounts, floor, ceiling, metrics) {
      const r = await call<{ prioritizationFee: number }[]>("getRecentPrioritizationFees", [accounts], metrics).catch(() => []);
      const fees = r.map((x) => x.prioritizationFee).filter((x) => x > 0).sort((a, b) => a - b);
      const p75 = fees.length ? fees[Math.min(fees.length - 1, Math.floor(fees.length * 0.75))] : 0;
      return Math.max(floor, Math.min(ceiling, p75));
    },
    save() {
      if (opts.mode === "record") writeFileSync(opts.file, JSON.stringify(log, null, 1));
    },
  };
}
