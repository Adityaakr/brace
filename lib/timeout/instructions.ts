/**
 * Instruction builders for the Timeout program and the few Phoenix
 * instructions a play needs. Output matches `@solana/kit`'s `Instruction`
 * shape (`programAddress`, `accounts[{address, role}]`, `data`), so the trade
 * flow can pass them straight to a kit transaction message, or map them to
 * web3.js `TransactionInstruction` with `toLegacyKeys`.
 *
 * Byte layouts are pinned by `__fixtures__/golden.json`, generated from the
 * Rust program and Phoenix's Rust SDK.
 */
import type { Address } from "@/lib/types";
import { Writer, pubkeyBytes } from "./bytes";
import {
  DELEGATE_SEED,
  PERMISSION_SEED,
  PHOENIX_GLOBAL_CONFIG,
  PLAY_SEED,
  POSITION_AUTHORITY_PERMISSION,
  SIGNER_ACTIONS_PER_PLAY,
  SYSTEM_PROGRAM_ID,
  SYSVAR_RECENT_BLOCKHASHES,
  SYSVAR_RENT,
  Tag,
  TIMEOUT_PROGRAM_ID,
  type Trigger,
} from "./constants";
import { timeoutNetwork } from "./network";
import { findProgramAddress } from "./pda";

const venue = () => timeoutNetwork().venueProgramId;
const logAuthority = () => timeoutNetwork().venueLogAuthority;

/** Same numbering as `@solana/kit`'s `AccountRole`. */
export const AccountRole = { READONLY: 0, WRITABLE: 1, READONLY_SIGNER: 2, WRITABLE_SIGNER: 3 } as const;
export type AccountRole = (typeof AccountRole)[keyof typeof AccountRole];

export interface AccountMeta {
  address: Address;
  role: AccountRole;
}

export interface TxInstruction {
  programAddress: Address;
  accounts: AccountMeta[];
  data: Uint8Array;
}

const ro = (address: Address): AccountMeta => ({ address, role: AccountRole.READONLY });
const rw = (address: Address): AccountMeta => ({ address, role: AccountRole.WRITABLE });
const signer = (address: Address): AccountMeta => ({ address, role: AccountRole.READONLY_SIGNER });
const payer = (address: Address): AccountMeta => ({ address, role: AccountRole.WRITABLE_SIGNER });

/** web3.js-style keys, for callers on `@solana/web3.js`. */
export function toLegacyKeys(ix: TxInstruction) {
  return ix.accounts.map((a) => ({
    pubkey: a.address,
    isSigner: a.role >= AccountRole.READONLY_SIGNER,
    isWritable: a.role === AccountRole.WRITABLE || a.role === AccountRole.WRITABLE_SIGNER,
  }));
}

// ------------------------------------------------------------------ addresses

export interface PlayAddresses {
  play: Address;
  playBump: number;
  delegate: Address;
  delegateBump: number;
  /** Phoenix permission PDA bridging the delegate to the owner. */
  permission: Address;
  permissionBump: number;
}

export function u64Le(v: bigint): Uint8Array {
  return new Writer(8).u64(v).done();
}

/** Every address a play uses, derived from the owner and the play id. */
export async function playAddresses(owner: Address, playId: bigint): Promise<PlayAddresses> {
  const [play, playBump] = await findProgramAddress(
    [PLAY_SEED, pubkeyBytes(owner), u64Le(playId)],
    TIMEOUT_PROGRAM_ID,
  );
  const [delegate, delegateBump] = await findProgramAddress([DELEGATE_SEED, pubkeyBytes(play)], TIMEOUT_PROGRAM_ID);
  const [permission, permissionBump] = await findProgramAddress(
    [PERMISSION_SEED, pubkeyBytes(owner), pubkeyBytes(delegate)],
    venue(),
  );
  return { play, playBump, delegate, delegateBump, permission, permissionBump };
}

/** Phoenix trader account PDA: `["trader", authority, [pdaIndex, subaccountIndex]]`. */
export async function traderAccountAddress(authority: Address, subaccountIndex = 0, pdaIndex = 0): Promise<Address> {
  const [trader] = await findProgramAddress(
    ["trader", pubkeyBytes(authority), Uint8Array.of(pdaIndex, subaccountIndex)],
    venue(),
  );
  return trader;
}

/** A random 64-bit play id; random so a squatter cannot pre-fund the PDA. */
export function newPlayId(): bigint {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return new DataView(b.buffer).getBigUint64(0, true);
}

/**
 * A random play id whose Phoenix permission PDA has bump 255. Phoenix finds
 * that PDA's bump on-chain (about 1.5k CU per failed bump), so a 255 bump
 * makes arming as cheap as it can be and its cost deterministic. Expected
 * 2 tries, about 1 ms.
 */
export async function newPlayIdFor(owner: Address, maxTries = 64): Promise<bigint> {
  let id = newPlayId();
  for (let i = 0; i < maxTries; i++, id = newPlayId()) {
    if ((await playAddresses(owner, id)).permissionBump === 255) return id;
  }
  return id;
}

// ------------------------------------------------------------------ Phoenix context

/** Exchange-wide Phoenix accounts (`GET /v1/view/exchange/keys`). */
export interface PhoenixExchangeKeys {
  globalConfig: Address;
  perpAssetMap: Address;
  globalTraderIndex: Address[];
  activeTraderBuffer: Address[];
}

/** One market's accounts and units (`GET /v1/view/exchange/markets`). */
export interface PhoenixMarketKeys {
  symbol: string;
  assetId: number;
  orderbook: Address;
  spline: Address;
  /** Tick size in quote lots per base lot. */
  tickSize: number;
  baseLotsDecimals: number;
  /** Taker fee as a fraction (0.00035 = 3.5 bp). */
  takerFee: number;
}

// ------------------------------------------------------------------ Timeout program

export interface ArmParams {
  owner: Address;
  traderAccount: Address;
  market: PhoenixMarketKeys;
  playId: bigint;
  cutBaseLots: bigint;
  restoreBaseLots: bigint;
  /** Unix seconds. */
  windowStart: bigint;
  windowEnd: bigint;
  leadSecs: number;
  restoreGraceSecs: number;
  cutLimitTicks: bigint;
  restoreLimitTicks: bigint;
  tipPerLegLamports: bigint;
  trigger: Trigger;
  /** Required for odds and outcome triggers. */
  attester?: Address;
}

export function encodeArmData(p: ArmParams, playBump: number, delegateBump: number): Uint8Array {
  return new Writer(113)
    .u8(Tag.Arm)
    .u64(p.playId)
    .u64(p.cutBaseLots)
    .u64(p.restoreBaseLots)
    .i64(p.windowStart)
    .i64(p.windowEnd)
    .u64(p.cutLimitTicks)
    .u64(p.restoreLimitTicks)
    .u64(p.tipPerLegLamports)
    .u32(p.leadSecs)
    .u32(p.restoreGraceSecs)
    .raw(p.attester ? pubkeyBytes(p.attester) : new Uint8Array(32))
    .u8(p.trigger)
    .u8(playBump)
    .u8(delegateBump)
    .pad(5)
    .done();
}

/**
 * The arm transaction body: Timeout `arm`, then Phoenix `CreatePermission` and
 * `SetPermission` granting this play's delegate the position-authority bit,
 * expiring at the restore deadline, for two signer actions. The owner signs
 * and pays; nothing else is delegated.
 */
export async function buildArmInstructions(p: ArmParams): Promise<{ instructions: TxInstruction[]; addresses: PlayAddresses; restoreDeadline: bigint }> {
  const addresses = await playAddresses(p.owner, p.playId);
  const restoreDeadline = p.windowEnd + BigInt(p.restoreGraceSecs);
  const arm: TxInstruction = {
    programAddress: TIMEOUT_PROGRAM_ID,
    accounts: [
      payer(p.owner),
      rw(addresses.play),
      ro(addresses.delegate),
      ro(p.traderAccount),
      ro(p.market.orderbook),
      ro(SYSTEM_PROGRAM_ID),
    ],
    data: encodeArmData(p, addresses.playBump, addresses.delegateBump),
  };
  return {
    instructions: [
      arm,
      createPermissionIx(p.owner, p.owner, addresses.delegate, addresses.permission),
      setPermissionIx(p.owner, addresses.delegate, addresses.permission, {
        permission: POSITION_AUTHORITY_PERMISSION,
        expiresAt: restoreDeadline,
        allowedSignerActions: SIGNER_ACTIONS_PER_PLAY,
      }),
    ],
    addresses,
    restoreDeadline,
  };
}

export function encodeCrankData(tag: typeof Tag.Cut | typeof Tag.Restore, keeperLimitTicks: bigint, gti: number, atb: number): Uint8Array {
  return new Writer(17).u8(tag).u64(keeperLimitTicks).u8(gti).u8(atb).pad(6).done();
}

export interface CrankParams {
  keeper: Address;
  owner: Address;
  playId: bigint;
  traderAccount: Address;
  market: Pick<PhoenixMarketKeys, "orderbook" | "spline">;
  exchange: PhoenixExchangeKeys;
  /** Attester signer, for attested legs. Otherwise the keeper is passed. */
  attester?: Address;
  /** Optional tighter price bound (0n or omitted = owner's bound). */
  keeperLimitTicks?: bigint;
}

/** Keeper crank for the cut (`leg = "cut"`) or the restore. */
export async function buildCrankInstruction(leg: "cut" | "restore", p: CrankParams): Promise<TxInstruction> {
  const a = await playAddresses(p.owner, p.playId);
  const gti = p.exchange.globalTraderIndex;
  const atb = p.exchange.activeTraderBuffer;
  return {
    programAddress: TIMEOUT_PROGRAM_ID,
    accounts: [
      payer(p.keeper),
      rw(a.play),
      ro(a.delegate),
      p.attester ? signer(p.attester) : ro(p.keeper),
      ro(venue()),
      ro(logAuthority()),
      rw(p.exchange.globalConfig),
      rw(a.permission),
      rw(p.traderAccount),
      rw(p.exchange.perpAssetMap),
      rw(p.market.orderbook),
      rw(p.market.spline),
      ...gti.map(rw),
      ...atb.map(rw),
    ],
    data: encodeCrankData(leg === "cut" ? Tag.Cut : Tag.Restore, p.keeperLimitTicks ?? 0n, gti.length, atb.length),
  };
}

/** Owner withdraws a play (any state). Pair with `revokePermissionIx`. */
export function buildCancelInstruction(owner: Address, play: Address): TxInstruction {
  return { programAddress: TIMEOUT_PROGRAM_ID, accounts: [payer(owner), rw(play)], data: Uint8Array.of(Tag.Cancel) };
}

/** Anyone closes a finished or expired play; rent goes back to the owner. */
export function buildCloseInstruction(caller: Address, play: Address, owner: Address): TxInstruction {
  return {
    programAddress: TIMEOUT_PROGRAM_ID,
    accounts: [signer(caller), rw(play), rw(owner)],
    data: Uint8Array.of(Tag.Close),
  };
}

export interface GuardParams {
  traderAccount: Address;
  notBefore: bigint;
  notAfter: bigint;
  minAbsBaseLots: bigint;
  maxAbsBaseLots: bigint;
  assetId: number;
  side: "long" | "short";
}

export function encodeGuardData(p: GuardParams): Uint8Array {
  return new Writer(41)
    .u8(Tag.Guard)
    .i64(p.notBefore)
    .i64(p.notAfter)
    .u64(p.minAbsBaseLots)
    .u64(p.maxAbsBaseLots)
    .u32(p.assetId)
    .u8(p.side === "long" ? 0 : 1)
    .pad(3)
    .done();
}

/** Path B guard: fails the transaction unless clock and position match. */
export function buildGuardInstruction(p: GuardParams): TxInstruction {
  return { programAddress: TIMEOUT_PROGRAM_ID, accounts: [ro(p.traderAccount)], data: encodeGuardData(p) };
}

// ------------------------------------------------------------------ Phoenix

const DISC = {
  createPermission: Uint8Array.of(0xbe, 0xb6, 0x1a, 0xa4, 0x9c, 0xdd, 0x08, 0x00),
  setPermission: Uint8Array.of(0x46, 0x7e, 0x29, 0xc2, 0xf5, 0xbd, 0x80, 0x08),
  placeMarketOrder: Uint8Array.of(0x5a, 0x76, 0xc0, 0xfc, 0xc0, 0x63, 0x27, 0x91),
};

export function createPermissionIx(payerAddress: Address, authority: Address, delegate: Address, permission: Address): TxInstruction {
  return {
    programAddress: venue(),
    accounts: [
      ro(venue()),
      ro(logAuthority()),
      payer(payerAddress),
      rw(permission),
      ro(authority),
      ro(delegate),
      ro(SYSTEM_PROGRAM_ID),
    ],
    data: DISC.createPermission.slice(),
  };
}

export interface PermissionGrant {
  permission: bigint;
  expiresAt: bigint | null;
  allowedSignerActions: bigint | null;
}

export function encodeSetPermissionData(g: PermissionGrant): Uint8Array {
  return new Writer(34).raw(DISC.setPermission).u64(g.permission).optI64(g.expiresAt).optI64(g.allowedSignerActions).done();
}

export function setPermissionIx(authority: Address, delegate: Address, permission: Address, grant: PermissionGrant): TxInstruction {
  return {
    programAddress: venue(),
    accounts: [ro(venue()), ro(logAuthority()), rw(permission), signer(authority), ro(delegate)],
    data: encodeSetPermissionData(grant),
  };
}

/** Revoke a play's delegate: `SetPermission` with no bits. */
export function revokePermissionIx(authority: Address, delegate: Address, permission: Address): TxInstruction {
  return setPermissionIx(authority, delegate, permission, { permission: 0n, expiresAt: null, allowedSignerActions: null });
}

export interface MarketOrderParams {
  trader: Address;
  traderAccount: Address;
  exchange: PhoenixExchangeKeys;
  market: Pick<PhoenixMarketKeys, "orderbook" | "spline">;
  side: "bid" | "ask";
  priceInTicks: bigint | null;
  numBaseLots: bigint;
  reduceOnly: boolean;
  clientOrderId?: bigint;
}

export function encodeMarketOrderData(p: Pick<MarketOrderParams, "side" | "priceInTicks" | "numBaseLots" | "reduceOnly" | "clientOrderId">): Uint8Array {
  return new Writer(80)
    .raw(DISC.placeMarketOrder)
    .u8(2) // IOC order packet
    .u8(p.side === "bid" ? 0 : 1)
    .optU64(p.priceInTicks)
    .u64(p.numBaseLots)
    .optU64(null) // num_quote_lots
    .u64(0n) // min_base_lots_to_fill
    .u64(0n) // min_quote_lots_to_fill
    .u8(1) // SelfTradeBehavior::CancelProvide
    .optU64(null) // match_limit
    .u128(p.clientOrderId ?? 0n)
    .optU64(null) // last_valid_slot
    .u8(p.reduceOnly ? 128 : 0)
    .bool(false) // cancel_existing
    .done();
}

/** A user-signed Phoenix market order (one-tap timeout, path B). */
export function placeMarketOrderIx(p: MarketOrderParams): TxInstruction {
  return {
    programAddress: venue(),
    accounts: [
      ro(venue()),
      ro(logAuthority()),
      rw(p.exchange.globalConfig ?? PHOENIX_GLOBAL_CONFIG),
      signer(p.trader),
      rw(p.traderAccount),
      rw(p.exchange.perpAssetMap),
      ...p.exchange.globalTraderIndex.map(rw),
      ...p.exchange.activeTraderBuffer.map(rw),
      rw(p.market.orderbook),
      rw(p.market.spline),
    ],
    data: encodeMarketOrderData(p),
  };
}

// ------------------------------------------------------------------ System: durable nonce

/** `SystemProgram::AdvanceNonceAccount`; must be the first instruction. */
export function advanceNonceIx(nonceAccount: Address, nonceAuthority: Address): TxInstruction {
  return {
    programAddress: SYSTEM_PROGRAM_ID,
    accounts: [rw(nonceAccount), ro(SYSVAR_RECENT_BLOCKHASHES), signer(nonceAuthority)],
    data: new Writer(4).u32(4).done(),
  };
}

/** `SystemProgram::WithdrawNonceAccount`: recover a nonce account's lamports. */
export function withdrawNonceIx(nonceAccount: Address, authority: Address, recipient: Address, lamports: bigint): TxInstruction {
  return {
    programAddress: SYSTEM_PROGRAM_ID,
    accounts: [rw(nonceAccount), rw(recipient), ro(SYSVAR_RECENT_BLOCKHASHES), ro(SYSVAR_RENT), signer(authority)],
    data: new Writer(12).u32(5).u64(lamports).done(),
  };
}

/** `SystemProgram::CreateAccount` + `InitializeNonceAccount` for a fresh nonce keypair. */
export function createNonceAccountIxs(fundingAccount: Address, nonceAccount: Address, authority: Address, lamports: bigint): TxInstruction[] {
  const NONCE_LEN = 80n;
  return [
    {
      programAddress: SYSTEM_PROGRAM_ID,
      accounts: [payer(fundingAccount), payer(nonceAccount)],
      data: new Writer(52).u32(0).u64(lamports).u64(NONCE_LEN).raw(pubkeyBytes(SYSTEM_PROGRAM_ID)).done(),
    },
    {
      programAddress: SYSTEM_PROGRAM_ID,
      accounts: [rw(nonceAccount), ro(SYSVAR_RECENT_BLOCKHASHES), ro(SYSVAR_RENT)],
      data: new Writer(36).u32(6).raw(pubkeyBytes(authority)).done(),
    },
  ];
}

// ------------------------------------------------------------------ Path B: pre-signed reduce

export interface PresignedReduceParams {
  trader: Address;
  traderAccount: Address;
  exchange: PhoenixExchangeKeys;
  market: Pick<PhoenixMarketKeys, "orderbook" | "spline" | "assetId">;
  /** Position the order was signed for. */
  side: "long" | "short";
  positionBaseLots: bigint;
  /** Base lots to remove. */
  reduceBaseLots: bigint;
  /** Worst price, in ticks (floor for a long's sell, cap for a short's buy). */
  limitTicks: bigint;
  /** Unix seconds the order may land between. */
  notBefore: bigint;
  notAfter: bigint;
  nonceAccount: Address;
  /** Tolerance on the position, in base lots, before the guard refuses. */
  positionSlackBaseLots?: bigint;
}

/**
 * Path B, nothing delegated: the trader signs this bundle ahead of time over
 * a durable nonce, and anyone can submit it in the window. The guard fails
 * the whole transaction outside the window or if the position is no longer
 * the one it was signed for; the order itself is reduce-only and price-capped.
 * The nonce makes it single-use. Instruction order matters: nonce first.
 */
export function presignedReduceInstructions(p: PresignedReduceParams): TxInstruction[] {
  const slack = p.positionSlackBaseLots ?? 0n;
  const min = p.positionBaseLots > slack ? p.positionBaseLots - slack : 1n;
  return [
    advanceNonceIx(p.nonceAccount, p.trader),
    buildGuardInstruction({
      traderAccount: p.traderAccount,
      notBefore: p.notBefore,
      notAfter: p.notAfter,
      minAbsBaseLots: min,
      maxAbsBaseLots: p.positionBaseLots + slack,
      assetId: p.market.assetId,
      side: p.side,
    }),
    placeMarketOrderIx({
      trader: p.trader,
      traderAccount: p.traderAccount,
      exchange: p.exchange,
      market: p.market,
      side: p.side === "long" ? "ask" : "bid",
      priceInTicks: p.limitTicks,
      numBaseLots: p.reduceBaseLots,
      reduceOnly: true,
    }),
  ];
}
