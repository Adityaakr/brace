import { createKeyPairSignerFromPrivateKeyBytes, getAddressEncoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import type { RpcClient } from "@/lib/trade/server/rpc";
import { preflight } from "./preflight";

const rpc = (lamports: number): RpcClient => ({
  call: async <T,>(method: string) => {
    if (method !== "getBalance") throw new Error(method);
    return { value: lamports } as T;
  },
  latestBlockhash: async () => ({ blockhash: "x", lastValidBlockHeight: 0n }),
  priorityFee: async () => 0,
});

async function secret() {
  const seed = new Uint8Array(32).map((_, i) => 200 - i);
  const signer = await createKeyPairSignerFromPrivateKeyBytes(seed, true);
  const bytes = new Uint8Array(64);
  bytes.set(seed);
  bytes.set(getAddressEncoder().encode(signer.address), 32);
  return { json: JSON.stringify([...bytes]), address: signer.address };
}

describe("preflight", () => {
  it("is ready with storage, a dedicated RPC, a funded commit key and an ops channel", async () => {
    const k = await secret();
    const env = { VERCEL: "1", BRACE_STORE: "postgres", DATABASE_URL: "postgres://u:p@db.example:5432/brace", CRON_SECRET: "c".repeat(20), BRACE_COMMIT_SECRET_KEY: k.json, BRACE_OPS_WEBHOOK_URL: "https://hooks.example/x" };
    const p = await preflight(rpc(15_000_000), "https://mainnet.helius-rpc.com/?api-key=SECRET", env);
    expect(p).toMatchObject({ ok: true, problems: [], storage: "postgres", rpcHost: "mainnet.helius-rpc.com", commit: { configured: true, address: k.address, balanceSol: 0.015 }, ops: ["webhook"] });
    expect(JSON.stringify(p)).not.toContain("SECRET");
  });

  it("names every gap in words", async () => {
    const k = await secret();
    const p = await preflight(rpc(1_000), "https://api.mainnet-beta.solana.com", { VERCEL: "1", BRACE_COMMIT_SECRET_KEY: k.json });
    expect(p.ok).toBe(false);
    expect(p.problems.join("\n")).toMatch(/No storage/);
    expect(p.problems.join("\n")).toMatch(/public mainnet RPC/);
    expect(p.problems.join("\n")).toMatch(new RegExp(`${k.address} holds 0.000001 SOL`));
    expect(p.problems.join("\n")).toMatch(/No ops alert channel/);
    expect(p.problems.join("\n")).toMatch(/No CRON_SECRET/);
    const none = await preflight(rpc(0), "https://rpc.example", {});
    expect(none.problems.join("\n")).toMatch(/No BRACE_COMMIT_SECRET_KEY/);
  });
});
