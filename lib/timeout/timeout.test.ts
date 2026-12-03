import { describe, expect, it } from "vitest";
import { JOBS_TEST_EVENT, solLong20x } from "@/lib/odds/fixtures";
import golden from "./__fixtures__/golden.json";
import { decodePlay, parseTimeoutEvents, playPhase } from "./account";
import { base58Decode, base58Encode, base64Encode, fromHex, toHex } from "./bytes";
import { PHOENIX_PROGRAM_ID, PlayStatus, TIMEOUT_PROGRAM_ID, Trigger, timeoutError } from "./constants";
import {
  AccountRole,
  buildArmInstructions,
  buildCrankInstruction,
  encodeArmData,
  encodeCrankData,
  encodeGuardData,
  encodeMarketOrderData,
  encodeSetPermissionData,
  placeMarketOrderIx,
  newPlayIdFor,
  playAddresses,
  presignedReduceInstructions,
  revokePermissionIx,
  traderAccountAddress,
  toLegacyKeys,
  type PhoenixMarketKeys,
} from "./instructions";
import { setTimeoutNetwork, STUB_VENUE } from "./network";
import { findProgramAddress, isOnCurve } from "./pda";
import { buildTimeoutTicket, priceToTicks, sizeToLots, ticksToPrice } from "./ticket";

const key = (seed: number) => base58Encode(new Uint8Array(32).fill(seed));
const playId = BigInt(golden.playId);

describe("bytes", () => {
  it("round-trips base58 including leading zeros", () => {
    for (const s of [golden.owner, golden.programId, "11111111111111111111111111111111"]) {
      expect(base58Encode(base58Decode(s))).toBe(s);
    }
    expect(toHex(fromHex("00ff10"))).toBe("00ff10");
    expect(() => base58Decode("0OIl")).toThrow();
  });
});

describe("PDAs match the Rust derivation", () => {
  it("derives play, delegate and Phoenix permission addresses", async () => {
    const a = await playAddresses(golden.owner, playId);
    expect(a.play).toBe(golden.play);
    expect(a.playBump).toBe(golden.playBump);
    expect(a.delegate).toBe(golden.delegate);
    expect(a.delegateBump).toBe(golden.delegateBump);
    expect(a.permission).toBe(golden.permission);
  });

  it("derives a Phoenix trader account PDA off the curve, per subaccount", async () => {
    const a = await traderAccountAddress(golden.owner, 0);
    const b = await traderAccountAddress(golden.owner, 1);
    expect(a).not.toBe(b);
    expect(isOnCurve(base58Decode(a))).toBe(false);
  });

  it("picks play ids whose Phoenix permission PDA has bump 255 (cheapest on-chain search)", async () => {
    const id = await newPlayIdFor(golden.owner);
    expect((await playAddresses(golden.owner, id)).permissionBump).toBe(255);
  });

  it("tells wallet keys (on curve) from PDAs (off curve)", () => {
    expect(isOnCurve(base58Decode(golden.owner))).toBe(true);
    expect(isOnCurve(base58Decode(golden.play))).toBe(false);
    expect(isOnCurve(base58Decode(golden.delegate))).toBe(false);
  });

  it("memoises lookups", async () => {
    const first = findProgramAddress(["play", base58Decode(golden.owner)], TIMEOUT_PROGRAM_ID);
    expect(findProgramAddress(["play", base58Decode(golden.owner)], TIMEOUT_PROGRAM_ID)).toBe(first);
    await first;
  });
});

describe("instruction bytes match the Rust encoders", () => {
  const market: PhoenixMarketKeys = {
    symbol: "SOL",
    assetId: 2,
    orderbook: key(5),
    spline: key(6),
    tickSize: 10,
    baseLotsDecimals: 2,
    takerFee: 0.00035,
  };
  const exchange = {
    globalConfig: "2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ",
    perpAssetMap: key(4),
    globalTraderIndex: [key(7)],
    activeTraderBuffer: [key(8), key(10)],
  };
  const arm = {
    owner: golden.owner,
    traderAccount: key(3),
    market,
    playId,
    cutBaseLots: 1_500n,
    restoreBaseLots: 1_200n,
    windowStart: 1_796_380_200n,
    windowEnd: 1_796_385_600n,
    leadSecs: 300,
    restoreGraceSecs: 1_800,
    cutLimitTicks: 140_000n,
    restoreLimitTicks: 160_000n,
    tipPerLegLamports: 25_000n,
    trigger: Trigger.Outcome,
    attester: golden.attester,
  } as const;

  it("arm, crank and guard", () => {
    expect(toHex(encodeArmData(arm, golden.playBump, golden.delegateBump))).toBe(golden.armData);
    expect(toHex(encodeCrankData(1, 141_000n, 1, 2))).toBe(golden.cutData);
    expect(toHex(encodeCrankData(2, 141_000n, 1, 2))).toBe(golden.restoreData);
    expect(
      toHex(
        encodeGuardData({
          traderAccount: key(3),
          notBefore: 1_796_380_200n,
          notAfter: 1_796_385_600n,
          minAbsBaseLots: 2_000n,
          maxAbsBaseLots: 2_500n,
          assetId: 2,
          side: "short",
        }),
      ),
    ).toBe(golden.guardData);
  });

  it("Phoenix permission and market order", () => {
    expect(
      toHex(encodeSetPermissionData({ permission: 1n << 13n, expiresAt: 1_796_387_400n, allowedSignerActions: 2n })),
    ).toBe(golden.setPermissionData);
    expect(toHex(revokePermissionIx(golden.owner, golden.delegate, golden.permission).data)).toBe(
      golden.revokePermissionData,
    );
    const order = placeMarketOrderIx({
      trader: golden.owner,
      traderAccount: key(3),
      exchange,
      market,
      side: "ask",
      priceInTicks: 140_000n,
      numBaseLots: 1_500n,
      reduceOnly: true,
      clientOrderId: 77n,
    });
    expect(toHex(order.data)).toBe(golden.marketOrderData);
    expect(toHex(encodeMarketOrderData({ side: "ask", priceInTicks: 140_000n, numBaseLots: 1_500n, reduceOnly: true, clientOrderId: 77n }))).toBe(golden.marketOrderData);
    const metas = toLegacyKeys(order).map((k) => `${k.pubkey}:${k.isSigner ? 1 : 0}${k.isWritable ? 1 : 0}`);
    expect(metas).toEqual(golden.marketOrderAccounts);
  });

  it("arm bundles the Phoenix grant: position authority, expiring, two actions", async () => {
    const { instructions, addresses, restoreDeadline } = await buildArmInstructions(arm);
    expect(instructions.map((i) => i.programAddress)).toEqual([TIMEOUT_PROGRAM_ID, PHOENIX_PROGRAM_ID, PHOENIX_PROGRAM_ID]);
    expect(addresses.play).toBe(golden.play);
    expect(restoreDeadline).toBe(1_796_387_400n);
    expect(toHex(instructions[0].data)).toBe(golden.armData);
    expect(toHex(instructions[1].data)).toBe(golden.createPermissionData);
    expect(toHex(instructions[2].data)).toBe(golden.setPermissionData);
    expect(instructions[0].accounts[0]).toEqual({ address: golden.owner, role: AccountRole.WRITABLE_SIGNER });
  });

  it("crank puts dynamic arenas last and the attester as a signer only when given", async () => {
    const ix = await buildCrankInstruction("cut", {
      keeper: key(11),
      owner: golden.owner,
      playId,
      traderAccount: key(3),
      market,
      exchange,
    });
    expect(ix.accounts).toHaveLength(15);
    expect(ix.accounts.slice(-3).map((a) => a.address)).toEqual([key(7), key(8), key(10)]);
    expect(ix.accounts[3]).toEqual({ address: key(11), role: AccountRole.READONLY });
    const attested = await buildCrankInstruction("restore", {
      keeper: key(11),
      owner: golden.owner,
      playId,
      traderAccount: key(3),
      market,
      exchange,
      attester: golden.attester,
    });
    expect(attested.accounts[3]).toEqual({ address: golden.attester, role: AccountRole.READONLY_SIGNER });
  });
});

describe("path B pre-signed reduce", () => {
  it("is nonce, then guard, then a reduce-only capped order", () => {
    const ixs = presignedReduceInstructions({
      trader: golden.owner,
      traderAccount: key(3),
      exchange: { globalConfig: key(1), perpAssetMap: key(4), globalTraderIndex: [key(7)], activeTraderBuffer: [key(8)] },
      market: { orderbook: key(5), spline: key(6), assetId: 2 },
      side: "short",
      positionBaseLots: 2_250n,
      reduceBaseLots: 1_500n,
      limitTicks: 160_000n,
      notBefore: 1_796_380_200n,
      notAfter: 1_796_385_600n,
      nonceAccount: key(12),
      positionSlackBaseLots: 250n,
    });
    expect(ixs.map((i) => i.programAddress)).toEqual(["11111111111111111111111111111111", TIMEOUT_PROGRAM_ID, PHOENIX_PROGRAM_ID]);
    expect(Array.from(ixs[0].data)).toEqual([4, 0, 0, 0]);
    // Same guard bytes the Rust side produces for a 2000..2500 short window.
    expect(toHex(ixs[1].data)).toBe(golden.guardData);
    expect(ixs[2].data[9]).toBe(0); // bid: buying back a short
    expect(ixs[2].data[ixs[2].data.length - 2]).toBe(128); // ReduceOnly
  });
});

describe("play account and events", () => {
  it("decodes the Rust-written account", () => {
    const play = decodePlay(fromHex(golden.playAccount));
    expect(play).not.toBeNull();
    expect(play!.status).toBe(PlayStatus.Cut);
    expect(play!.side).toBe("short");
    expect(play!.owner).toBe(golden.owner);
    expect(play!.positionAtArm).toBe(-2_000n);
    expect(play!.removedBaseLots).toBe(1_500n);
    expect(play!.restoreDeadline).toBe(1_796_387_400n);
    expect(play!.attester).toBe(golden.attester);
    expect(decodePlay(new Uint8Array(golden.playAccountLen))).toBeNull();
  });

  it("walks a play through its phases", () => {
    const play = decodePlay(fromHex(golden.playAccount))!;
    expect(playPhase(play, play.windowEnd - 1n)).toEqual({ phase: "waiting-restore", opensAt: play.windowEnd });
    expect(playPhase(play, play.windowEnd)).toEqual({ phase: "restore-due", closesAt: play.restoreDeadline });
    expect(playPhase(play, play.restoreDeadline + 1n)).toEqual({ phase: "expired", reason: "restore-missed" });
    const armed = { ...play, status: PlayStatus.Armed };
    expect(playPhase(armed, 0n).phase).toBe("waiting-cut");
    expect(playPhase(armed, play.windowStart).phase).toBe("cut-due");
  });

  it("parses events only from our program's frame", () => {
    const le = (v: bigint) => {
      const b = new Uint8Array(8);
      new DataView(b.buffer).setBigInt64(0, v, true);
      return base64Encode(b);
    };
    const play = base64Encode(base58Decode(golden.play));
    const logs = [
      `Program ${TIMEOUT_PROGRAM_ID} invoke [1]`,
      `Program ${PHOENIX_PROGRAM_ID} invoke [2]`,
      `Program data: ${base64Encode(Uint8Array.of(2))} ${play} ${le(1n)} ${le(2n)}`,
      `Program ${PHOENIX_PROGRAM_ID} success`,
      `Program data: ${base64Encode(Uint8Array.of(2))} ${play} ${le(2000n)} ${le(500n)} ${le(140000n)} ${le(1796380200n)}`,
      `Program ${TIMEOUT_PROGRAM_ID} success`,
    ];
    expect(parseTimeoutEvents(logs)).toEqual([
      { kind: "cut", play: golden.play, before: 2000n, after: 500n, priceLimitTicks: 140000n, ts: 1796380200n },
    ]);
  });

  it("maps program errors to copy", () => {
    expect(timeoutError(6007)?.name).toBe("TooEarly");
    expect(timeoutError(1)).toBeNull();
  });
});

describe("ticket", () => {
  const sol: PhoenixMarketKeys = {
    symbol: "SOL",
    assetId: 2,
    orderbook: key(5),
    spline: key(6),
    tickSize: 10,
    baseLotsDecimals: 2,
    takerFee: 0.00035,
  };

  it("converts prices and sizes to Phoenix units", () => {
    expect(priceToTicks(150, sol, "floor")).toBe(150_000n);
    expect(priceToTicks(149.9999, sol, "ceil")).toBe(150_000n);
    expect(priceToTicks(149.9999, sol, "floor")).toBe(149_999n);
    expect(ticksToPrice(150_000n, sol)).toBe(150);
    expect(sizeToLots(20, 2)).toBe(2_000n);
    expect(sizeToLots(0.019, 2)).toBe(1n);
  });

  it("prices the brief's example: $10k SOL long at 20x cut to 5x costs $5.25", () => {
    const t = buildTimeoutTicket(solLong20x(), sol, JOBS_TEST_EVENT, { nowMs: Date.UTC(2026, 11, 4), solPriceUsd: 100 });
    expect(t.actionable).toBe(true);
    expect(t.cutSize).toBeCloseTo(75, 6);
    expect(t.cutBaseLots).toBe(7_500n);
    expect(t.restoreBaseLots).toBe(7_500n);
    expect(t.costs.tradingFeesUsd).toBeCloseTo(5.25, 6);
    expect(t.leverageBefore).toBeCloseTo(20, 6);
    expect(t.leverageAfter).toBeCloseTo(5, 1);
    expect(t.distanceBefore).toBeCloseTo(0.0306, 3);
    expect(t.distanceAfter).toBeGreaterThan(0.18);
    expect(t.oddsAfter!.withEvent).toBeLessThan(t.oddsBefore.withEvent / 100);
    // Cut fires 5 minutes before the 8:30 ET print; restore an hour after.
    expect(t.schedule.windowStart).toBe(Date.UTC(2026, 11, 4, 13, 25) / 1000);
    expect(t.schedule.windowEnd).toBe(Date.UTC(2026, 11, 4, 14, 30) / 1000);
    expect(t.schedule.restoreDeadline).toBe(t.schedule.windowEnd + 1_800);
    // Long: the cut sells no lower than 10% under mark; the restore buys no higher than 5% over.
    expect(t.bounds.cutLimitPrice).toBeCloseTo(90, 6);
    expect(t.bounds.restoreLimitPrice).toBeCloseTo(105, 6);
    expect(t.costs.tipsLamports).toBe(40_000n);
    expect(t.costs.totalUsd).toBeCloseTo(5.25 + 0.0045, 6);
  });

  it("mirrors for shorts and refuses when there is nothing to cut", () => {
    const short = buildTimeoutTicket(solLong20x({ side: "short" }), sol, JOBS_TEST_EVENT, { nowMs: 0 });
    expect(short.bounds.cutLimitPrice).toBeCloseTo(110, 6);
    expect(short.bounds.restoreLimitPrice).toBeCloseTo(95, 6);
    const calm = buildTimeoutTicket(solLong20x({ notional: 2_000, size: 20, leverage: 4 }), sol, JOBS_TEST_EVENT, { nowMs: 0 });
    expect(calm.actionable).toBe(false);
    expect(calm.reason).toMatch(/target/);
    const late = buildTimeoutTicket(solLong20x(), sol, JOBS_TEST_EVENT, { nowMs: Date.UTC(2027, 0, 1) });
    expect(late.reason).toMatch(/over/);
  });

  it("an odds trigger arms the whole window with a lead", () => {
    const t = buildTimeoutTicket(solLong20x(), sol, JOBS_TEST_EVENT, { nowMs: 0, trigger: Trigger.Odds, cutMinutesBefore: 120 });
    expect(t.schedule.leadSecs).toBe(7_200);
    expect(t.schedule.windowStart).toBe(Date.UTC(2026, 11, 4, 13, 30) / 1000);
    expect(t.schedule.cutAt).toBe(t.schedule.windowStart - 7_200);
  });
});

describe("network switch", () => {
  it("routes Phoenix instructions and the permission PDA to the devnet stub venue", async () => {
    try {
      setTimeoutNetwork("devnet");
      const devnet = await playAddresses(golden.owner, playId);
      expect(devnet.play).toBe(golden.play); // Timeout's own PDAs do not move
      expect(devnet.permission).not.toBe(golden.permission);
      const [expected] = await findProgramAddress(["permission", base58Decode(golden.owner), base58Decode(devnet.delegate)], STUB_VENUE);
      expect(devnet.permission).toBe(expected);
      const revoke = revokePermissionIx(golden.owner, devnet.delegate, devnet.permission);
      expect(revoke.programAddress).toBe(STUB_VENUE);
      expect(revoke.accounts[0].address).toBe(STUB_VENUE);
    } finally {
      setTimeoutNetwork("mainnet");
    }
    expect((await playAddresses(golden.owner, playId)).permission).toBe(golden.permission);
  });
});
