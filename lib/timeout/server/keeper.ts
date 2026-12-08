/**
 * Keeper runner: scan Timeout plays, crank the due legs, close finished ones.
 *
 * Every transaction is simulated before it is sent, so a leg that would fail
 * (too early, no fill inside the bound, position changed) costs one RPC call
 * and no fee. A dry run never signs, so it sends the RPC nothing it could
 * land. Sent transactions go through the trade relay's
 * rebroadcast-until-confirmed loop.
 *
 * Cost per round: 1 getProgramAccounts + 1 blockhash + per action
 * (1 simulate, and if it passes ~2-6 send/status calls).
 */
import { isAddress, type KeyPairSigner } from "@solana/kit";
import type { RpcClient, RpcMetrics } from "@/lib/trade/server/rpc";
import type { SendOptions } from "@/lib/trade/server/send";
import type { Address } from "@/lib/types";
import { decodePlay, type PlayAccount } from "../account";
import { base58Encode, base64Decode } from "../bytes";
import { COMPUTE_UNIT_LIMITS, PLAY_ACCOUNT_LEN, PLAY_DISCRIMINATOR, TIMEOUT_PROGRAM_ID } from "../constants";
import {
  buildCloseInstruction,
  buildCrankInstruction,
  type PhoenixExchangeKeys,
  type TxInstruction,
} from "../instructions";
import { planKeeperRound, type KeeperAction } from "../keeper";
import { simulateThenSend } from "./tx";

export { describeSimError } from "./tx";

export interface PhoenixMarketRef {
  orderbook: Address;
  spline: Address;
}

/** A due leg that needs the play's attester to co-sign. */
export interface AttestedLeg {
  kind: "cut" | "restore";
  play: Address;
  account: PlayAccount;
  attester: Address;
}

export interface KeeperDeps {
  rpc: RpcClient;
  keeper: KeyPairSigner;
  /** Attester signers this keeper may use for odds/outcome legs. */
  attesters?: KeyPairSigner[];
  /**
   * Whether to co-sign an attested leg now. The attester's signature is the
   * trigger itself: on an odds cut it says the odds crossed the owner's line,
   * on an outcome restore that the event resolved as priced. Holding the key
   * is not enough, so without a policy, or when it declines or throws, the
   * leg is not signed and is reported in `awaitingAttester`.
   */
  approveAttested?: (leg: AttestedLeg) => boolean | Promise<boolean>;
  exchange: PhoenixExchangeKeys;
  /** Orderbook address -> market accounts. */
  marketByOrderbook: (orderbook: Address) => PhoenixMarketRef | null;
  /** Close finished and expired plays (refunds rent to owners). Default true. */
  closeFinished?: boolean;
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

const CLOCK_SYSVAR = "SysvarC1ock11111111111111111111111111111111";

/** The cluster's `Clock.unix_timestamp`, as programs see it. */
export async function clusterTime(rpc: RpcClient, metrics?: RpcMetrics): Promise<bigint> {
  const r = await rpc.call<{ value: { data: [string, string] } | null }>(
    "getAccountInfo",
    [CLOCK_SYSVAR, { encoding: "base64", commitment: "confirmed" }],
    metrics,
  );
  if (!r.value) throw new Error("no clock sysvar");
  const data = base64Decode(r.value.data[0]);
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigInt64(32, true);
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
  const wall = deps.nowSecs?.() ?? BigInt(Math.floor(Date.now() / 1000));
  const dryRun = deps.dryRun ?? true;
  const signers = new Map<string, KeyPairSigner>((deps.attesters ?? []).map((s) => [s.address, s]));

  const plays = await fetchPlays(deps.rpc, metrics);
  const planAt = (t: bigint) => planKeeperRound(plays, t, { attesters: new Set(signers.keys()), closeFinished: deps.closeFinished });
  let plan = planAt(wall);
  // The program judges windows by the cluster clock, which can trail wall
  // time by seconds. When wall time says something is due, re-plan on the
  // chain's own clock (one call) so a leg is never sent a moment too early.
  if (plan.actions.length > 0 && !deps.nowSecs) {
    const chain = await clusterTime(deps.rpc, metrics).catch(() => null);
    if (chain !== null) plan = planAt(chain);
  }
  const awaitingAttester = [...plan.awaitingAttester];
  // With no attestation policy an attested leg can never be signed: hold it
  // here, before any RPC call.
  const candidates = plan.actions.filter((a) => {
    if (deps.approveAttested || !isAttested(a)) return true;
    awaitingAttester.push(a.play);
    return false;
  });
  const maxActions = deps.maxActions ?? 16;
  const outcomes: ActionOutcome[] = [];
  if (candidates.length === 0) {
    return { scanned: plays.length, outcomes, awaitingAttester, nextWakeSecs: plan.nextWakeSecs, rpcCalls: metrics.calls, elapsedMs: performance.now() - started };
  }

  const fee = deps.priorityFeeMicroLamports ?? 50_000;

  // Sequential on purpose: legs of different plays touch the same Phoenix
  // orderbook and arenas, so parallel sends would only contend for locks.
  let attempted = 0;
  for (const action of candidates) {
    if (!(attempted < maxActions)) break;
    // Ask the policy right before signing, so an approval is never older
    // than the send it allows (earlier legs can take a while to confirm).
    if (isAttested(action) && !(await approves(action, deps.approveAttested, log))) {
      awaitingAttester.push(action.play);
      continue;
    }
    attempted++;
    const base = { play: action.play, kind: action.kind };
    const ix = await instructionsFor(action, deps);
    if (typeof ix === "string") {
      outcomes.push({ ...base, state: "skipped", reason: ix });
      continue;
    }
    const attester = action.kind !== "close" && action.attester ? signers.get(action.attester) : undefined;
    // Per leg, after its approval: the client caches it for seconds, and a
    // slow policy or a long confirm never ages the next leg's lifetime.
    const blockhash = await deps.rpc.latestBlockhash(metrics);
    const result = await simulateThenSend({
      rpc: deps.rpc,
      payer: deps.keeper,
      signers: attester ? [attester] : [],
      instructions: [ix],
      computeUnits: COMPUTE_UNIT_LIMITS[action.kind],
      priorityFeeMicroLamports: fee,
      blockhash,
      dryRun,
      send: deps.send,
      metrics,
    });
    switch (result.state) {
      case "rejected":
        log(`skip ${action.kind} ${action.play}: ${result.reason}`);
        outcomes.push({ ...base, state: "skipped", reason: result.reason });
        break;
      case "simulated":
        outcomes.push({ ...base, state: "simulated", unitsConsumed: result.unitsConsumed });
        break;
      case "confirmed":
        log(`${action.kind} ${action.play} confirmed ${result.signature}`);
        outcomes.push({ ...base, state: "confirmed", signature: result.signature });
        break;
      default:
        outcomes.push({ ...base, state: result.state, signature: result.signature, reason: result.reason });
    }
  }

  return {
    scanned: plays.length,
    outcomes,
    awaitingAttester,
    nextWakeSecs: plan.nextWakeSecs,
    rpcCalls: metrics.calls,
    elapsedMs: performance.now() - started,
  };
}

/**
 * The keeper CLI's attestation policy, from its environment. Unset: none, so
 * attested legs wait. `sign-when-due` co-signs a due attested leg without
 * checking odds or outcome, so it is for rehearsals and must name the plays it
 * covers in `TIMEOUT_ATTEST_PLAYS` (comma-separated play addresses): a
 * production attester key must never start signing every user's plays.
 */
export function attestPolicyFromEnv(env: Readonly<Record<string, string | undefined>>): KeeperDeps["approveAttested"] {
  const policy = env.TIMEOUT_ATTEST_POLICY;
  if (policy === undefined || policy === "") return undefined;
  if (policy !== "sign-when-due") throw new Error("TIMEOUT_ATTEST_POLICY must be unset or sign-when-due.");
  const plays = new Set((env.TIMEOUT_ATTEST_PLAYS ?? "").split(",").map((p) => p.trim()).filter(Boolean));
  if (plays.size === 0) throw new Error("TIMEOUT_ATTEST_POLICY=sign-when-due needs TIMEOUT_ATTEST_PLAYS: the play addresses it may sign for.");
  const bad = [...plays].filter((p) => !isAddress(p));
  if (bad.length > 0) throw new Error(`TIMEOUT_ATTEST_PLAYS: not a play address: ${bad.join(", ")}`);
  return (leg) => plays.has(leg.play);
}

const isAttested = (a: KeeperAction): a is Extract<KeeperAction, { kind: "cut" | "restore" }> & { attester: Address } =>
  a.kind !== "close" && a.attester !== null;

/** Does the policy approve this attested leg now? Fails closed: no policy, any answer but `true`, or an error. */
async function approves(
  action: Extract<KeeperAction, { kind: "cut" | "restore" }> & { attester: Address },
  approve: KeeperDeps["approveAttested"],
  log: (line: string) => void,
): Promise<boolean> {
  if (!approve) return false;
  try {
    return (await approve({ kind: action.kind, play: action.play, account: action.account, attester: action.attester })) === true;
  } catch (e) {
    log(`hold ${action.kind} ${action.play}: attestation policy failed: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}
