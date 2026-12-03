/**
 * Keeper runner: scan Timeout plays, crank the due legs, close finished ones.
 *
 * Every transaction is simulated with the keeper's real signature before it
 * is sent, so a leg that would fail (too early, no fill inside the bound,
 * position changed) costs one RPC call and no fee. Sent transactions go
 * through the trade relay's rebroadcast-until-confirmed loop.
 *
 * Cost per round: 1 getProgramAccounts + 1 blockhash + per action
 * (1 simulate, and if it passes ~2-6 send/status calls).
 */
import {
  address,
  appendTransactionMessageInstructions,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import type { RpcClient, RpcMetrics } from "@/lib/trade/server/rpc";
import { sendAndConfirm, type SendOptions } from "@/lib/trade/server/send";
import type { Address } from "@/lib/types";
import { decodePlay, type PlayAccount } from "../account";
import { base58Encode, base64Decode } from "../bytes";
import { PLAY_ACCOUNT_LEN, PLAY_DISCRIMINATOR, TIMEOUT_PROGRAM_ID, timeoutError } from "../constants";
import {
  buildCloseInstruction,
  buildCrankInstruction,
  type PhoenixExchangeKeys,
  type TxInstruction,
} from "../instructions";
import { planKeeperRound, type KeeperAction } from "../keeper";

const COMPUTE_BUDGET = address("ComputeBudget111111111111111111111111111111");
/** Measured on the mainnet-fork test: cut 60k, restore 57k CU. ×1.6 headroom. */
const CU_LIMIT = { cut: 100_000, restore: 100_000, close: 10_000 } as const;

export interface PhoenixMarketRef {
  orderbook: Address;
  spline: Address;
}

export interface KeeperDeps {
  rpc: RpcClient;
  keeper: KeyPairSigner;
  /** Attester signers this keeper may use for odds/outcome legs. */
  attesters?: KeyPairSigner[];
  exchange: PhoenixExchangeKeys;
  /** Orderbook address -> market accounts. */
  marketByOrderbook: (orderbook: Address) => PhoenixMarketRef | null;
  /** Simulate only. Default true: sending must be asked for. */
  dryRun?: boolean;
  priorityFeeMicroLamports?: number;
  /** Most actions per round. Default 16. */
  maxActions?: number;
  nowSecs?: () => bigint;
  log?: (line: string) => void;
  /** Overrides for the confirm loop (tests inject a fast sleep). */
  send?: Omit<Partial<SendOptions>, "lastValidBlockHeight">;
}

export type ActionOutcome =
  | { play: Address; kind: KeeperAction["kind"]; state: "simulated"; unitsConsumed: number | null }
  | { play: Address; kind: KeeperAction["kind"]; state: "confirmed"; signature: string }
  | { play: Address; kind: KeeperAction["kind"]; state: "skipped"; reason: string }
  | { play: Address; kind: KeeperAction["kind"]; state: "failed" | "expired"; signature?: string; reason: string };

export interface KeeperRound {
  scanned: number;
  outcomes: ActionOutcome[];
  awaitingAttester: Address[];
  nextWakeSecs: bigint | null;
  rpcCalls: number;
  elapsedMs: number;
}

/** All play accounts, decoded. One RPC call, filtered server-side. */
export async function fetchPlays(rpc: RpcClient, metrics?: RpcMetrics): Promise<{ address: Address; account: PlayAccount }[]> {
  const rows = await rpc.call<{ pubkey: string; account: { data: [string, string] } }[]>(
    "getProgramAccounts",
    [
      TIMEOUT_PROGRAM_ID,
      {
        encoding: "base64",
        commitment: "confirmed",
        filters: [
          { dataSize: PLAY_ACCOUNT_LEN },
          { memcmp: { offset: 0, bytes: base58Encode(new TextEncoder().encode(PLAY_DISCRIMINATOR)) } },
        ],
      },
    ],
    metrics,
  );
  const out: { address: Address; account: PlayAccount }[] = [];
  for (const row of rows) {
    const account = decodePlay(base64Decode(row.account.data[0]));
    if (account) out.push({ address: row.pubkey, account });
  }
  return out;
}

function toKitInstruction(ix: TxInstruction): Instruction {
  return {
    programAddress: address(ix.programAddress),
    accounts: ix.accounts.map((a) => ({ address: address(a.address), role: a.role })),
    data: ix.data,
  };
}

function computeBudget(units: number, microLamports: number): Instruction[] {
  const limit = new Uint8Array(5);
  limit[0] = 2;
  new DataView(limit.buffer).setUint32(1, units, true);
  const price = new Uint8Array(9);
  price[0] = 3;
  new DataView(price.buffer).setBigUint64(1, BigInt(microLamports), true);
  return [
    { programAddress: COMPUTE_BUDGET, data: limit },
    { programAddress: COMPUTE_BUDGET, data: price },
  ];
}

interface SimValue {
  err: unknown;
  logs: string[] | null;
  unitsConsumed?: number;
}

/** `{InstructionError:[i,{Custom:n}]}` -> our error copy, else a short string. */
export function describeSimError(err: unknown, logs: readonly string[] | null): string {
  const ie = (err as { InstructionError?: [number, unknown] } | null)?.InstructionError;
  const custom = ie && typeof ie[1] === "object" && ie[1] !== null ? (ie[1] as { Custom?: number }).Custom : undefined;
  if (typeof custom === "number") {
    const ours = timeoutError(custom);
    if (ours) return `${ours.name}: ${ours.message}`;
    return `program error ${custom}`;
  }
  const last = logs?.filter((l) => /failed|error/i.test(l)).at(-1);
  return last ?? JSON.stringify(err);
}

async function instructionsFor(action: KeeperAction, deps: KeeperDeps): Promise<TxInstruction | string> {
  const { account } = action;
  if (action.kind === "close") return buildCloseInstruction(deps.keeper.address, action.play, account.owner);
  const market = deps.marketByOrderbook(account.orderbook);
  if (!market) return `unknown Phoenix market for orderbook ${account.orderbook}`;
  return buildCrankInstruction(action.kind, {
    keeper: deps.keeper.address,
    owner: account.owner,
    playId: account.playId,
    traderAccount: account.traderAccount,
    market,
    exchange: deps.exchange,
    attester: action.attester ?? undefined,
  });
}

/** Run one keeper round. Safe to call on a schedule; idempotent per leg. */
export async function runKeeperRound(deps: KeeperDeps): Promise<KeeperRound> {
  const started = performance.now();
  const metrics: RpcMetrics = { calls: 0 };
  const log = deps.log ?? (() => undefined);
  const now = deps.nowSecs?.() ?? BigInt(Math.floor(Date.now() / 1000));
  const dryRun = deps.dryRun ?? true;
  const signers = new Map<string, KeyPairSigner>((deps.attesters ?? []).map((s) => [s.address, s]));

  const plays = await fetchPlays(deps.rpc, metrics);
  const plan = planKeeperRound(plays, now, { attesters: new Set(signers.keys()) });
  const actions = plan.actions.slice(0, deps.maxActions ?? 16);
  const outcomes: ActionOutcome[] = [];
  if (actions.length === 0) {
    return { scanned: plays.length, outcomes, awaitingAttester: plan.awaitingAttester, nextWakeSecs: plan.nextWakeSecs, rpcCalls: metrics.calls, elapsedMs: performance.now() - started };
  }

  const { blockhash, lastValidBlockHeight } = await deps.rpc.latestBlockhash(metrics);
  const fee = deps.priorityFeeMicroLamports ?? 50_000;

  // Sequential on purpose: legs of different plays touch the same Phoenix
  // orderbook and arenas, so parallel sends would only contend for locks.
  for (const action of actions) {
    const base = { play: action.play, kind: action.kind };
    const ix = await instructionsFor(action, deps);
    if (typeof ix === "string") {
      outcomes.push({ ...base, state: "skipped", reason: ix });
      continue;
    }
    const extra = action.kind !== "close" && action.attester ? signers.get(action.attester) : undefined;
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(deps.keeper, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash as never, lastValidBlockHeight }, m),
      (m) => appendTransactionMessageInstructions([...computeBudget(CU_LIMIT[action.kind], fee), toKitInstruction(ix)], m),
    );
    // Attester signer: attach to its account meta so kit collects its signature.
    const withSigner = extra
      ? {
          ...message,
          instructions: message.instructions.map((i) => ({
            ...i,
            accounts: i.accounts?.map((a) => (a.address === extra.address ? { ...a, signer: extra } : a)),
          })),
        }
      : message;
    const signed = await signTransactionMessageWithSigners(withSigner as typeof message);
    const wire = getBase64EncodedWireTransaction(signed);
    const signature = getSignatureFromTransaction(signed);

    const sim = await deps.rpc
      .call<{ value: SimValue }>("simulateTransaction", [wire, { encoding: "base64", sigVerify: true, commitment: "confirmed" }], metrics)
      .catch((e: unknown) => ({ value: { err: e instanceof Error ? e.message : String(e), logs: null } as SimValue }));
    if (sim.value.err) {
      const reason = describeSimError(sim.value.err, sim.value.logs);
      log(`skip ${action.kind} ${action.play}: ${reason}`);
      outcomes.push({ ...base, state: "skipped", reason });
      continue;
    }
    if (dryRun) {
      outcomes.push({ ...base, state: "simulated", unitsConsumed: sim.value.unitsConsumed ?? null });
      continue;
    }
    const status = await sendAndConfirm(deps.rpc, wire, signature, { ...deps.send, lastValidBlockHeight }, metrics);
    if (status.state === "confirmed") {
      log(`${action.kind} ${action.play} confirmed ${signature}`);
      outcomes.push({ ...base, state: "confirmed", signature });
    } else {
      const reason = status.state === "failed" ? status.error : "blockhash expired before confirmation";
      outcomes.push({ ...base, state: status.state === "failed" ? "failed" : "expired", signature, reason });
    }
  }

  return {
    scanned: plays.length,
    outcomes,
    awaitingAttester: plan.awaitingAttester,
    nextWakeSecs: plan.nextWakeSecs,
    rpcCalls: metrics.calls,
    elapsedMs: performance.now() - started,
  };
}
