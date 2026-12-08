import { generateKeyPairSigner, type KeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import type { RpcClient } from "@/lib/trade/server/rpc";
import golden from "./__fixtures__/golden.json";
import { decodePlay, type PlayAccount } from "./account";
import { base58Decode, base58Encode, base64Decode, base64Encode, fromHex } from "./bytes";
import { PlayStatus, TIMEOUT_PROGRAM_ID } from "./constants";
import { isClosable, planKeeperRound } from "./keeper";
import { attestPolicyFromEnv, describeSimError, runKeeperRound } from "./server/keeper";

const ATTESTER_OFFSET = 256;
const STATUS_OFFSET = 11;
const FLAGS_OFFSET = 14;
const key = (seed: number) => base58Encode(new Uint8Array(32).fill(seed));

function playBytes(patch: { status?: number; flags?: number; attester?: string } = {}): Uint8Array {
  const b = fromHex(golden.playAccount);
  if (patch.status !== undefined) b[STATUS_OFFSET] = patch.status;
  if (patch.flags !== undefined) b[FLAGS_OFFSET] = patch.flags;
  if (patch.attester) b.set(base58Decode(patch.attester), ATTESTER_OFFSET);
  return b;
}

const base = decodePlay(playBytes())!;
const at = (account: PlayAccount, address = golden.play) => ({ address, account });

describe("planKeeperRound", () => {
  it("cranks due legs by deadline and waits for the next opening", () => {
    const armed = { ...base, status: PlayStatus.Armed, flags: 0 };
    const cut = { ...base, flags: 0 };
    const early = { ...armed, windowStart: base.windowStart + 10_000n, windowEnd: base.windowEnd + 10_000n };
    const plan = planKeeperRound([at(early, "early"), at(cut, "restore"), at(armed, "cut")], base.windowStart);
    // At windowStart the cut is due (closes at windowEnd); the restore is not yet open.
    expect(plan.actions.map((a) => `${a.kind}:${a.play}`)).toEqual(["cut:cut"]);
    expect(plan.nextWakeSecs).toBe(base.windowEnd);
  });

  it("holds attested legs unless this keeper holds the attester key", () => {
    const now = base.windowEnd;
    expect(planKeeperRound([at(base)], now).awaitingAttester).toEqual([golden.play]);
    const plan = planKeeperRound([at(base)], now, { attesters: new Set([golden.attester]) });
    expect(plan.actions).toHaveLength(1);
    expect(plan.actions[0]).toMatchObject({ kind: "restore", attester: golden.attester });
  });

  it("closes finished and expired plays, matching the program's rule", () => {
    const done = { ...base, status: PlayStatus.Restored };
    const plan = planKeeperRound([at(done, "done"), at(base, "late")], base.restoreDeadline + 1n);
    expect(plan.actions.map((a) => `${a.kind}:${a.play}`)).toEqual(["close:done", "close:late"]);
    expect(isClosable(base, base.restoreDeadline)).toBe(false);
    expect(isClosable(base, base.restoreDeadline + 1n)).toBe(true);
    expect(isClosable({ ...base, status: PlayStatus.Armed }, base.windowEnd)).toBe(true);
  });
});

describe("describeSimError", () => {
  it("maps our custom codes to copy", () => {
    expect(describeSimError({ InstructionError: [2, { Custom: 6011 }] }, [])).toMatch(/^NoFill/);
    expect(describeSimError({ InstructionError: [2, { Custom: 1 }] }, [])).toBe("program error 1");
    // AccountNotFound is the fee payer with no SOL: say so, as the trade flow does.
    expect(describeSimError("AccountNotFound", ["Program x failed: boom"])).toMatch(/no SOL/);
    expect(describeSimError({ InstructionError: [0, "InvalidAccountData"] }, ["Program x failed: boom"])).toBe("Program x failed: boom");
  });
});

interface Call {
  method: string;
  params: unknown[];
}

let chainNow = 0n;

function fakeRpc(accounts: Uint8Array[], sim: (wire: Uint8Array) => { err: unknown; logs: string[]; unitsConsumed?: number }) {
  const calls: Call[] = [];
  const rpc: RpcClient = {
    async call<T>(method: string, params: unknown[], metrics?: { calls: number }): Promise<T> {
      if (metrics) metrics.calls++;
      calls.push({ method, params });
      switch (method) {
        case "getProgramAccounts":
          return accounts.map((data, i) => ({ pubkey: i === 0 ? golden.play : key(40 + i), account: { data: [base64Encode(data), "base64"] } })) as T;
        case "simulateTransaction":
          return { value: sim(base64Decode(params[0] as string)) } as T;
        case "sendTransaction":
          return "sig" as T;
        case "getAccountInfo": {
          // Clock sysvar: unix_timestamp at byte 32.
          const clock = new Uint8Array(40);
          new DataView(clock.buffer).setBigInt64(32, chainNow, true);
          return { value: { data: [base64Encode(clock), "base64"] } } as T;
        }
        case "getSignatureStatuses":
          return { value: [{ slot: 9, err: null, confirmationStatus: "confirmed" }] } as T;
        default:
          throw new Error(`unexpected ${method}`);
      }
    },
    async latestBlockhash() {
      calls.push({ method: "latestBlockhash", params: [] });
      return { blockhash: key(77), lastValidBlockHeight: 1_000n };
    },
    async priorityFee() {
      return 0;
    },
  };
  return { rpc, calls };
}

const exchange = {
  globalConfig: "2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ",
  perpAssetMap: key(4),
  globalTraderIndex: [key(7)],
  activeTraderBuffer: [key(8)],
};

describe("runKeeperRound", () => {
  let keeper: KeyPairSigner;
  let attester: KeyPairSigner;
  const setup = async () => {
    keeper ??= await generateKeyPairSigner();
    attester ??= await generateKeyPairSigner();
  };

  // Audit B7-01: holding the attester key is not a reason to sign. The
  // attester's signature is the trigger (odds crossed the line, the event
  // resolved as priced), so with no policy saying so the keeper signs nothing.
  it("never co-signs an attested leg without an approving policy", async () => {
    await setup();
    const { rpc, calls } = fakeRpc([playBytes({ attester: attester.address })], () => ({ err: null, logs: [] }));
    const round = await runKeeperRound({
      rpc,
      keeper,
      attesters: [attester],
      exchange,
      marketByOrderbook: (ob) => ({ orderbook: ob, spline: key(6) }),
      nowSecs: () => base.windowEnd,
    });
    expect(round.outcomes).toEqual([]);
    expect(round.awaitingAttester).toEqual([golden.play]);
    expect(calls.map((c) => c.method)).toEqual(["getProgramAccounts"]);
  });

  it("holds an attested leg the policy declines, or fails to judge", async () => {
    await setup();
    const declines = [
      () => false,
      () => 1 as unknown as boolean, // truthy is not approval
      () => Promise.reject(new Error("odds feed down")),
      (): boolean => {
        throw new Error("no outcome yet");
      },
    ];
    for (const approveAttested of declines) {
      const { rpc, calls } = fakeRpc([playBytes({ attester: attester.address })], () => ({ err: null, logs: [] }));
      const round = await runKeeperRound({
        rpc,
        keeper,
        attesters: [attester],
        approveAttested,
        exchange,
        marketByOrderbook: (ob) => ({ orderbook: ob, spline: key(6) }),
        nowSecs: () => base.windowEnd,
      });
      expect(round.outcomes).toEqual([]);
      expect(round.awaitingAttester).toEqual([golden.play]);
      expect(calls.map((c) => c.method)).toEqual(["getProgramAccounts"]);
    }
  });

  it("filters the scan server-side and signs an approved attested leg with both keys", async () => {
    await setup();
    let signatures = 0;
    const { rpc, calls } = fakeRpc([playBytes({ attester: attester.address })], (wire) => {
      signatures = wire[0];
      return { err: null, logs: [], unitsConsumed: 56_860 };
    });
    const asked: string[] = [];
    const round = await runKeeperRound({
      rpc,
      keeper,
      attesters: [attester],
      approveAttested: (leg) => {
        asked.push(`${leg.kind}:${leg.play}:${leg.attester}`);
        return true;
      },
      exchange,
      marketByOrderbook: (ob) => (ob === key(5) ? { orderbook: ob, spline: key(6) } : null),
      nowSecs: () => base.windowEnd,
    });
    expect(asked).toEqual([`restore:${golden.play}:${attester.address}`]);
    expect(round.outcomes).toEqual([{ play: golden.play, kind: "restore", state: "simulated", unitsConsumed: 56_860 }]);
    expect(signatures).toBe(2);
    const scan = calls[0].params as [string, { filters: unknown[] }];
    expect(scan[0]).toBe(TIMEOUT_PROGRAM_ID);
    expect(scan[1].filters).toEqual([{ dataSize: 320 }, { memcmp: { offset: 0, bytes: base58Encode(new TextEncoder().encode("brcplay1")) } }]);
    expect(round.rpcCalls).toBe(2); // scan + simulate (blockhash is cached by the client)
  });

  it("asks the policy right before each attested leg is signed, and only for legs it will run", async () => {
    await setup();
    const events: string[] = [];
    const attested = playBytes({ attester: attester.address });
    const { rpc } = fakeRpc([attested, attested, attested, attested], () => {
      events.push("simulate");
      return { err: null, logs: [] };
    });
    const round = await runKeeperRound({
      rpc,
      keeper,
      attesters: [attester],
      approveAttested: (leg) => {
        events.push(`approve ${leg.play}`);
        return leg.play !== key(41); // decline the second play
      },
      exchange,
      marketByOrderbook: (ob) => ({ orderbook: ob, spline: key(6) }),
      nowSecs: () => base.windowEnd,
      maxActions: 2,
    });
    // An approval is never older than the send it allows; a declined leg does
    // not use up a slot; nothing past maxActions is asked about (key(43)).
    expect(events).toEqual([`approve ${golden.play}`, "simulate", `approve ${key(41)}`, `approve ${key(42)}`, "simulate"]);
    expect(round.outcomes.map((o) => o.play)).toEqual([golden.play, key(42)]);
    expect(round.awaitingAttester).toEqual([key(41)]);
  });

  it("a dry run never signs, so the RPC never holds a transaction it could land", async () => {
    await setup();
    const sims: { wire: Uint8Array; sigVerify: unknown }[] = [];
    let signed = 0;
    const spy = (s: KeyPairSigner): KeyPairSigner => ({
      ...s,
      signTransactions: (txs, config) => {
        signed++;
        return s.signTransactions(txs, config);
      },
    });
    for (const dryRun of [true, false]) {
      signed = 0;
      const { rpc, calls } = fakeRpc([playBytes({ attester: attester.address })], (wire) => ({ err: null, logs: [], unitsConsumed: wire.length }));
      const round = await runKeeperRound({
        rpc,
        keeper: spy(keeper),
        attesters: [spy(attester)],
        approveAttested: () => true,
        exchange,
        marketByOrderbook: (ob) => ({ orderbook: ob, spline: key(6) }),
        nowSecs: () => base.windowEnd,
        dryRun,
        send: { sleep: async () => undefined },
      });
      // A dry run never asks a key to sign; a real send asks both.
      expect(signed).toBe(dryRun ? 0 : 2);
      // A dry run has no signature to report; a real send does.
      if (dryRun) expect(round.outcomes[0]).toEqual({ play: golden.play, kind: "restore", state: "simulated", unitsConsumed: expect.any(Number) });
      else expect(round.outcomes[0]).toMatchObject({ state: "confirmed", signature: expect.any(String) });
      const sim = calls.find((c) => c.method === "simulateTransaction")!;
      sims.push({ wire: base64Decode(sim.params[0] as string), sigVerify: (sim.params[1] as { sigVerify: unknown }).sigVerify });
    }
    const [dry, live] = sims;
    // Keeper and attester: the attester's signature is the trigger itself.
    expect(dry.sigVerify).toBe(false);
    expect(dry.wire[0]).toBe(2);
    expect(dry.wire.slice(1, 129).every((b) => b === 0)).toBe(true);
    expect(live.sigVerify).toBe(true);
    expect(live.wire[0]).toBe(2);
    expect(live.wire.slice(1, 65).some((b) => b !== 0)).toBe(true);
    expect(live.wire.slice(65, 129).some((b) => b !== 0)).toBe(true);
    // Same message either way: only the signature bytes differ.
    expect(dry.wire.slice(129)).toEqual(live.wire.slice(129));
  });

  it("skips a leg whose simulation fails, without sending", async () => {
    await setup();
    const { rpc, calls } = fakeRpc([playBytes({ flags: 0 })], () => ({ err: { InstructionError: [2, { Custom: 6011 }] }, logs: [] }));
    const round = await runKeeperRound({
      rpc,
      keeper,
      exchange,
      marketByOrderbook: (ob) => ({ orderbook: ob, spline: key(6) }),
      nowSecs: () => base.windowEnd,
      dryRun: false,
    });
    expect(round.outcomes[0]).toMatchObject({ state: "skipped", reason: expect.stringMatching(/^NoFill/) });
    expect(calls.some((c) => c.method === "sendTransaction")).toBe(false);
  });

  it("sends and confirms when not a dry run; unknown markets are skipped", async () => {
    await setup();
    const { rpc, calls } = fakeRpc([playBytes({ flags: 0 }), playBytes({ flags: 0 })], () => ({ err: null, logs: [] }));
    let first = true;
    const round = await runKeeperRound({
      rpc,
      keeper,
      exchange,
      marketByOrderbook: (ob) => {
        const hit = first ? { orderbook: ob, spline: key(6) } : null;
        first = false;
        return hit;
      },
      nowSecs: () => base.windowEnd,
      dryRun: false,
      send: { sleep: async () => undefined },
    });
    expect(round.outcomes.map((o) => o.state)).toEqual(["confirmed", "skipped"]);
    expect(calls.filter((c) => c.method === "sendTransaction")).toHaveLength(1);
  });

  it("re-plans on the cluster clock when wall time runs ahead of it", async () => {
    await setup();
    const { rpc, calls } = fakeRpc([playBytes({ flags: 0 })], () => ({ err: null, logs: [] }));
    chainNow = base.windowEnd - 3n; // chain still inside the window: restore not yet open
    const realNow = Date.now;
    Date.now = () => Number(base.windowEnd + 1n) * 1000;
    try {
      const round = await runKeeperRound({ rpc, keeper, exchange, marketByOrderbook: () => ({ orderbook: key(5), spline: key(6) }) });
      expect(round.outcomes).toEqual([]);
      expect(round.nextWakeSecs).toBe(base.windowEnd);
      expect(calls.map((c) => c.method)).toEqual(["getProgramAccounts", "getAccountInfo"]);
    } finally {
      Date.now = realNow;
    }
  });

  it("does nothing, cheaply, when no leg is due", async () => {
    await setup();
    const { rpc, calls } = fakeRpc([playBytes({ flags: 0 })], () => ({ err: null, logs: [] }));
    const round = await runKeeperRound({ rpc, keeper, exchange, marketByOrderbook: () => null, nowSecs: () => base.windowEnd - 1n });
    expect(round.outcomes).toEqual([]);
    expect(round.nextWakeSecs).toBe(base.windowEnd);
    expect(calls.map((c) => c.method)).toEqual(["getProgramAccounts"]);
  });
});

describe("attestPolicyFromEnv", () => {
  const leg = (play: string) => ({ kind: "cut" as const, play, account: base, attester: golden.attester });
  it("has no policy unless one is asked for", () => {
    expect(attestPolicyFromEnv({})).toBeUndefined();
    expect(attestPolicyFromEnv({ TIMEOUT_ATTEST_POLICY: "" })).toBeUndefined();
    expect(() => attestPolicyFromEnv({ TIMEOUT_ATTEST_POLICY: "always" })).toThrow(/must be unset or sign-when-due/);
  });
  it("signs when due only for the plays it names", () => {
    expect(() => attestPolicyFromEnv({ TIMEOUT_ATTEST_POLICY: "sign-when-due" })).toThrow(/TIMEOUT_ATTEST_PLAYS/);
    expect(() => attestPolicyFromEnv({ TIMEOUT_ATTEST_POLICY: "sign-when-due", TIMEOUT_ATTEST_PLAYS: " , " })).toThrow(/TIMEOUT_ATTEST_PLAYS/);
    const approve = attestPolicyFromEnv({ TIMEOUT_ATTEST_POLICY: "sign-when-due", TIMEOUT_ATTEST_PLAYS: `${key(1)}, ${key(2)}` })!;
    expect(approve(leg(key(1)))).toBe(true);
    expect(approve(leg(key(2)))).toBe(true);
    expect(approve(leg(key(3)))).toBe(false);
    expect(() => attestPolicyFromEnv({ TIMEOUT_ATTEST_POLICY: "sign-when-due", TIMEOUT_ATTEST_PLAYS: `${key(1)},play-one` })).toThrow(/not a play address: play-one/);
  });
});
