/**
 * Setup instructions for the devnet stub venue (`programs/stub-venue`).
 * Devnet only: they stand in for "list a market" and "open a position in the
 * Phoenix app". Orders and permissions use the normal builders.
 */
import type { Address } from "@/lib/types";
import { Writer, pubkeyBytes } from "./bytes";
import { SYSTEM_PROGRAM_ID } from "./constants";
import { AccountRole, type PhoenixExchangeKeys, type TxInstruction } from "./instructions";
import { STUB_VENUE } from "./network";
import { findProgramAddress } from "./pda";

const tag = (s: string) => new TextEncoder().encode(s);

export async function stubMarketAddresses(assetId: number): Promise<{ orderbook: Address; spline: Address }> {
  const id = new Writer(4).u32(assetId).done();
  const [orderbook] = await findProgramAddress(["orderbook", id], STUB_VENUE);
  const [spline] = await findProgramAddress(["spline", id], STUB_VENUE);
  return { orderbook, spline };
}

/** Exchange-wide accounts on the stub: unallocated PDAs (Timeout only passes them through). */
export async function stubExchangeKeys(): Promise<PhoenixExchangeKeys> {
  const pda = async (s: string) => (await findProgramAddress([s], STUB_VENUE))[0];
  return {
    globalConfig: await pda("global-config"),
    perpAssetMap: await pda("perp-asset-map"),
    globalTraderIndex: [await pda("global-trader-index")],
    activeTraderBuffer: [await pda("active-trader-buffer")],
  };
}

export async function stubInitMarketIx(payer: Address, assetId: number, markTicks: bigint): Promise<TxInstruction> {
  const { orderbook } = await stubMarketAddresses(assetId);
  return {
    programAddress: STUB_VENUE,
    accounts: [
      { address: payer, role: AccountRole.WRITABLE_SIGNER },
      { address: orderbook, role: AccountRole.WRITABLE },
      { address: SYSTEM_PROGRAM_ID, role: AccountRole.READONLY },
    ],
    data: new Writer(20).raw(tag("stubmkt0")).u32(assetId).u64(markTicks).done(),
  };
}

export async function stubSetMarkIx(signer: Address, assetId: number, markTicks: bigint): Promise<TxInstruction> {
  const { orderbook } = await stubMarketAddresses(assetId);
  return {
    programAddress: STUB_VENUE,
    accounts: [
      { address: orderbook, role: AccountRole.WRITABLE },
      { address: signer, role: AccountRole.READONLY_SIGNER },
    ],
    data: new Writer(16).raw(tag("stubmark")).u64(markTicks).done(),
  };
}

export async function stubTraderAddress(authority: Address, subaccountIndex = 0): Promise<Address> {
  const [trader] = await findProgramAddress(["trader", pubkeyBytes(authority), Uint8Array.of(0, subaccountIndex)], STUB_VENUE);
  return trader;
}

export async function stubInitTraderIx(authority: Address, subaccountIndex: number, assetId: number): Promise<TxInstruction> {
  return {
    programAddress: STUB_VENUE,
    accounts: [
      { address: authority, role: AccountRole.WRITABLE_SIGNER },
      { address: await stubTraderAddress(authority, subaccountIndex), role: AccountRole.WRITABLE },
      { address: SYSTEM_PROGRAM_ID, role: AccountRole.READONLY },
    ],
    data: new Writer(13).raw(tag("stubtrd0")).u8(subaccountIndex).u32(assetId).done(),
  };
}

export async function stubSetPositionIx(authority: Address, subaccountIndex: number, baseLots: bigint): Promise<TxInstruction> {
  return {
    programAddress: STUB_VENUE,
    accounts: [
      { address: authority, role: AccountRole.READONLY_SIGNER },
      { address: await stubTraderAddress(authority, subaccountIndex), role: AccountRole.WRITABLE },
    ],
    data: new Writer(16).raw(tag("stubposn")).i64(baseLots).done(),
  };
}
