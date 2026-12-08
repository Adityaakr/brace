/**
 * Is this deployment ready to freeze, commit and settle judging week? Read
 * only: the commit key's address and SOL balance, storage, RPC host (never
 * its query string), ops channels and World. Served by /api/cron/watch.
 */
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { worldConfig } from "@/lib/world/config";
import type { RpcClient } from "@/lib/trade/server/rpc";
import { parseCommitSecret } from "./commit";
import { opsChannels } from "./ops";
import { storeBackend, type StoreBackend } from "./store";

/** A memo commit costs 5,000 lamports plus a small priority fee; 0.01 SOL is ~1,000 of them. */
export const MIN_COMMIT_SOL = 0.002;

export interface Preflight {
  ok: boolean;
  problems: string[];
  storage: StoreBackend;
  rpcHost: string;
  commit: { configured: boolean; address: string | null; balanceSol: number | null; error: string | null };
  ops: string[];
  world: { configured: boolean };
  cron: { secret: boolean };
}

export async function preflight(rpc: RpcClient, rpcUrl: string, env: Record<string, string | undefined> = process.env): Promise<Preflight> {
  const problems: string[] = [];
  const storage = storeBackend(env);
  if (storage === "missing") problems.push("No storage: set BRACE_STORE=postgres and DATABASE_URL, or snapshots, commitments and receipts cannot be stored.");
  let host = "?";
  try {
    host = new URL(rpcUrl).host;
  } catch {
    problems.push("SOLANA_RPC_URL is not a URL.");
  }
  if (/api\.mainnet-beta\.solana\.com/.test(host)) problems.push("SOLANA_RPC_URL is the public mainnet RPC: rate-limited, set a dedicated one.");
  const commit: Preflight["commit"] = { configured: false, address: null, balanceSol: null, error: null };
  if (env.BRACE_COMMIT_SECRET_KEY?.trim()) {
    commit.configured = true;
    try {
      const signer = await createKeyPairSignerFromBytes(parseCommitSecret(env.BRACE_COMMIT_SECRET_KEY));
      commit.address = signer.address;
      const r = await rpc.call<{ value: number }>("getBalance", [signer.address, { commitment: "confirmed" }], undefined, { retries: 1, timeoutMs: 5_000 });
      commit.balanceSol = r.value / 1e9;
      if (commit.balanceSol < MIN_COMMIT_SOL) problems.push(`Commit key ${signer.address} holds ${commit.balanceSol} SOL; fund it with at least 0.01 SOL.`);
    } catch (err) {
      commit.error = err instanceof Error ? err.message : String(err);
      problems.push(`Commit key: ${commit.error}`);
    }
  } else problems.push("No BRACE_COMMIT_SECRET_KEY: quotes are frozen but not committed on Solana.");
  const ops = opsChannels(env);
  if (!ops.length) problems.push("No ops alert channel: set BRACE_OPS_TELEGRAM_CHAT_ID, BRACE_OPS_WEBHOOK_URL or BRACE_OPS_EMAIL.");
  let world: { configured: boolean; error?: string };
  try {
    world = { configured: worldConfig(env).configured };
  } catch (err) {
    // A bad WORLD_*_URL must not stop the watchdog from checking the releases.
    world = { configured: false, error: err instanceof Error ? err.message : String(err) };
    problems.push(`World config: ${world.error}`);
  }
  const cron = { secret: !!env.CRON_SECRET };
  if (!cron.secret && env.VERCEL) problems.push("No CRON_SECRET: the cron and watch routes refuse every caller.");
  return { ok: problems.length === 0, problems, storage, rpcHost: host, commit, ops, world, cron };
}
