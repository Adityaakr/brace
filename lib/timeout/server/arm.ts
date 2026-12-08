/**
 * Server side of arming a Timeout play from the app: resolve the venue
 * (Phoenix on mainnet, a manifest on the fork or devnet), build the owner's
 * one transaction (Timeout arm + Phoenix permission grant), simulate it
 * unsigned, and hand it back for the wallet to sign. Never signs anything.
 *
 * Config: SOLANA_RPC_URL picks the cluster; NEXT_PUBLIC_TIMEOUT_NETWORK picks
 * the venue (mainnet | fork | devnet); TIMEOUT_VENUE_FILE points the fork and
 * devnet at the manifest `pnpm timeout:fork` / `pnpm timeout:devnet` write.
 */
import { readFileSync } from "node:fs";
import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { readTradeConfig } from "@/lib/trade/config";
import { createRpc, type RpcClient, type RpcMetrics } from "@/lib/trade/server/rpc";
import type { Address } from "@/lib/types";
import { decodePlay, playPhase, type PlayAccount, type PlayPhase } from "../account";
import { base58Encode, base64Decode } from "../bytes";
import { COMPUTE_UNIT_LIMITS, PLAY_ACCOUNT_LEN, PLAY_DISCRIMINATOR, TIMEOUT_PROGRAM_ID, Trigger } from "../constants";
import {
  buildArmInstructions,
  newPlayIdFor,
  traderAccountAddress,
  type PhoenixExchangeKeys,
  type PhoenixMarketKeys,
  type PlayAddresses,
} from "../instructions";
import { explorerTx, timeoutNetwork } from "../network";
import { stubTraderAddress } from "../stub";
import { computeBudget, describeSimError, toKitInstruction } from "./tx";

export interface TimeoutVenue {
  exchange: PhoenixExchangeKeys;
  markets: PhoenixMarketKeys[];
}

export class TimeoutRequestError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "TimeoutRequestError";
  }
}

let venueCache: { at: number; venue: Promise<TimeoutVenue> } | null = null;

/** The venue's exchange keys and markets, cached 10 minutes. */
export function resolveVenue(env: Record<string, string | undefined> = process.env): Promise<TimeoutVenue> {
  if (venueCache && Date.now() - venueCache.at < 600_000) return venueCache.venue;
  const load = async (): Promise<TimeoutVenue> => {
    const file = env.TIMEOUT_VENUE_FILE;
    if (file) {
      const v = JSON.parse(readFileSync(file, "utf8")) as { exchange: PhoenixExchangeKeys; market: PhoenixMarketKeys };
      return { exchange: v.exchange, markets: [v.market] };
    }
    if (timeoutNetwork().name === "devnet") throw new TimeoutRequestError("Set TIMEOUT_VENUE_FILE for devnet (pnpm timeout:devnet writes it).", 500);
    const { exchangeSnapshot, phoenix } = await import("@/lib/trade/server/phoenix");
    const snap = await exchangeSnapshot(phoenix(readTradeConfig()));
    return {
      exchange: {
        globalConfig: snap.exchange.globalConfig,
        perpAssetMap: snap.exchange.perpAssetMap,
        globalTraderIndex: [...snap.exchange.globalTraderIndex],
        activeTraderBuffer: [...snap.exchange.activeTraderBuffer],
      },
      markets: snap.markets.map((m) => ({
        symbol: m.symbol.replace(/-PERP$/i, "").toUpperCase(),
        assetId: m.assetId,
        orderbook: m.marketPubkey,
        spline: m.splinePubkey,
        tickSize: m.tickSize,
        baseLotsDecimals: m.baseLotsDecimals,
        takerFee: m.takerFee,
      })),
    };
  };
  const venue = load().catch((e: unknown) => {
    venueCache = null;
    throw e;
  });
  venueCache = { at: Date.now(), venue };
  return venue;
}

export interface ArmRequest {
  owner: Address;
  symbol: string;
  subaccountIndex: number;
  /** Base lots and price bounds, as decimal strings (u64). */
  cutBaseLots: string;
  restoreBaseLots: string;
  cutLimitTicks: string;
  restoreLimitTicks: string;
  /** Unix seconds. */
  windowStart: number;
  windowEnd: number;
  leadSecs: number;
  restoreGraceSecs: number;
  tipPerLegLamports?: string;
  trigger?: Trigger;
  attester?: Address;
}

export interface ArmBuildResult {
  network: string;
  /** base64 unsigned v0 transaction; the owner's wallet signs it. */
  transaction: string;
  lastValidBlockHeight: string;
  simulation: { ok: boolean; error: string | null; unitsConsumed: number | null; logs: string[] };
  playId: string;
  addresses: PlayAddresses;
  traderAccount: Address;
  summary: string;
  metrics: { rpcCalls: number; buildMs: number };
}

const U64 = /^\d{1,20}$/;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Validate an untrusted JSON body. Returns an error string when invalid. */
export function parseArmRequest(body: unknown): ArmRequest | string {
  if (!body || typeof body !== "object") return "Expected a JSON object.";
  const b = body as Record<string, unknown>;
  if (typeof b.owner !== "string" || !BASE58.test(b.owner)) return "owner must be a wallet address.";
  if (typeof b.symbol !== "string" || !/^[A-Za-z0-9]{1,16}$/.test(b.symbol)) return "symbol is required.";
  for (const k of ["cutBaseLots", "restoreBaseLots", "cutLimitTicks", "restoreLimitTicks"] as const) {
    if (typeof b[k] !== "string" || !U64.test(b[k] as string)) return `${k} must be a decimal string.`;
  }
  if (b.tipPerLegLamports !== undefined && (typeof b.tipPerLegLamports !== "string" || !U64.test(b.tipPerLegLamports))) {
    return "tipPerLegLamports must be a decimal string.";
  }
  for (const k of ["windowStart", "windowEnd", "leadSecs", "restoreGraceSecs", "subaccountIndex"] as const) {
    if (typeof b[k] !== "number" || !Number.isInteger(b[k])) return `${k} must be an integer.`;
  }
  if ((b.subaccountIndex as number) < 0 || (b.subaccountIndex as number) > 255) return "subaccountIndex must be 0..255.";
  if (b.trigger !== undefined && ![Trigger.Clock, Trigger.Odds, Trigger.Outcome].includes(b.trigger as Trigger)) return "unknown trigger.";
  if (b.attester !== undefined && (typeof b.attester !== "string" || !BASE58.test(b.attester))) return "attester must be an address.";
  return b as unknown as ArmRequest;
}

export async function buildArmTransaction(
  req: ArmRequest,
  deps: { rpc?: RpcClient; venue?: TimeoutVenue } = {},
): Promise<ArmBuildResult> {
  const t0 = performance.now();
  const metrics: RpcMetrics = { calls: 0 };
  const rpc = deps.rpc ?? createRpc(readTradeConfig().rpcUrl);
  const venue = deps.venue ?? (await resolveVenue());
  const market = venue.markets.find((m) => m.symbol.toUpperCase() === req.symbol.toUpperCase());
  if (!market) throw new TimeoutRequestError(`No ${req.symbol} market on this venue.`, 404);
  const network = timeoutNetwork();
  const traderAccount =
    network.name === "devnet" ? await stubTraderAddress(req.owner, req.subaccountIndex) : await traderAccountAddress(req.owner, req.subaccountIndex);
  const playId = await newPlayIdFor(req.owner);
  const { instructions, addresses } = await buildArmInstructions({
    owner: req.owner,
    traderAccount,
    market,
    playId,
    cutBaseLots: BigInt(req.cutBaseLots),
    restoreBaseLots: BigInt(req.restoreBaseLots),
    windowStart: BigInt(req.windowStart),
    windowEnd: BigInt(req.windowEnd),
    leadSecs: req.leadSecs,
    restoreGraceSecs: req.restoreGraceSecs,
    cutLimitTicks: BigInt(req.cutLimitTicks),
    restoreLimitTicks: BigInt(req.restoreLimitTicks),
    tipPerLegLamports: BigInt(req.tipPerLegLamports ?? "20000"),
    trigger: req.trigger ?? Trigger.Clock,
    attester: req.attester,
  });

  const { blockhash, lastValidBlockHeight } = await rpc.latestBlockhash(metrics);
  const payer = createNoopSigner(address(req.owner));
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash as never, lastValidBlockHeight }, m),
    (m) =>
      appendTransactionMessageInstructions(
        [...computeBudget(COMPUTE_UNIT_LIMITS.arm, readTradeConfig().priorityFeeMicroLamports), ...instructions.map((ix) => toKitInstruction(ix))],
        m,
      ),
  );
  const transaction = getBase64EncodedWireTransaction(compileTransaction(message));
  const simulate = () =>
    rpc
      .call<{ value: { err: unknown; logs: string[] | null; unitsConsumed?: number } }>(
        "simulateTransaction",
        [transaction, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, commitment: "confirmed" }],
        metrics,
      )
      .catch((e: unknown) => ({ value: { err: e instanceof Error ? e.message : String(e), logs: null } as { err: unknown; logs: string[] | null; unitsConsumed?: number } }));
  let sim = await simulate();
  // A load-balanced RPC node may not have seen the blockhash yet (see lib/trade/server/build.ts).
  if (sim.value.err === "BlockhashNotFound") {
    await new Promise((r) => setTimeout(r, 600));
    sim = await simulate();
  }
  const error = sim.value.err ? describeSimError(sim.value.err, sim.value.logs) : null;
  return {
    network: network.name,
    transaction,
    lastValidBlockHeight: lastValidBlockHeight.toString(),
    simulation: { ok: error === null, error, unitsConsumed: sim.value.unitsConsumed ?? null, logs: (sim.value.logs ?? []).slice(-30) },
    playId: playId.toString(),
    addresses,
    traderAccount,
    summary: `Arm a Timeout on ${market.symbol}: cut ${req.cutBaseLots} lots in the window, restore up to ${req.restoreBaseLots} after. Grants this play's delegate trading (not withdrawal) for two actions.`,
    metrics: { rpcCalls: metrics.calls, buildMs: Math.round(performance.now() - t0) },
  };
}

export interface PlayView {
  address: Address;
  account: PlayAccount;
  phase: PlayPhase;
}

/** A wallet's plays (one filtered getProgramAccounts on the owner field). */
export async function listPlays(owner: Address, deps: { rpc?: RpcClient; nowSecs?: bigint } = {}): Promise<PlayView[]> {
  const rpc = deps.rpc ?? createRpc(readTradeConfig().rpcUrl);
  const rows = await rpc.call<{ pubkey: string; account: { data: [string, string] } }[]>("getProgramAccounts", [
    TIMEOUT_PROGRAM_ID,
    {
      encoding: "base64",
      commitment: "confirmed",
      filters: [
        { dataSize: PLAY_ACCOUNT_LEN },
        { memcmp: { offset: 0, bytes: base58Encode(new TextEncoder().encode(PLAY_DISCRIMINATOR)) } },
        { memcmp: { offset: 24, bytes: owner } },
      ],
    },
  ]);
  const now = deps.nowSecs ?? BigInt(Math.floor(Date.now() / 1000));
  const out: PlayView[] = [];
  for (const row of rows) {
    const account = decodePlay(base64Decode(row.account.data[0]));
    if (account) out.push({ address: row.pubkey, account, phase: playPhase(account, now) });
  }
  return out.sort((a, b) => (a.account.windowStart < b.account.windowStart ? 1 : -1));
}

/** JSON-safe (bigints as strings) for API responses. */
export function toJson<T>(value: T): unknown {
  return JSON.parse(JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)));
}

export { explorerTx };
