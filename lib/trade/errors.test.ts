import { describe, expect, it } from "vitest";
import { humanizeSimulationError, humanizeWalletError, trimLogs } from "./errors";

describe("humanizeSimulationError", () => {
  it("prefers the decoded program error", () => {
    expect(humanizeSimulationError({ err: { InstructionError: [0, { Custom: 20481 }] }, programErrorName: "MarginInsufficient" })).toMatch(
      /Not enough margin/,
    );
  });

  it("maps transaction-wide errors", () => {
    expect(humanizeSimulationError({ err: "BlockhashNotFound" })).toMatch(/expired/);
    expect(humanizeSimulationError({ err: { InsufficientFundsForRent: { account_index: 0 } } })).toMatch(/SOL/);
  });

  it("falls back to log patterns", () => {
    expect(humanizeSimulationError({ err: {}, logs: ["Program log: Order not fully filled"] })).toMatch(/slippage cap/);
    expect(humanizeSimulationError({ err: {}, logs: ["Program log: ReduceOnly violation"] })).toMatch(/Reduce-only/);
  });

  it("uses the IDL message when nothing else matches", () => {
    expect(humanizeSimulationError({ err: {}, programErrorMessage: "Accounts must be distinct" })).toBe(
      "Phoenix rejected the transaction: Accounts must be distinct.",
    );
    expect(humanizeSimulationError({ err: {} })).toMatch(/Nothing was sent/);
  });
});

describe("humanizeWalletError", () => {
  it("detects user rejection by code and by message", () => {
    expect(humanizeWalletError({ code: 4001, message: "x" }).rejected).toBe(true);
    expect(humanizeWalletError(new Error("User rejected the request.")).rejected).toBe(true);
    expect(humanizeWalletError(new Error("Wallet is locked")).message).toMatch(/Unlock/);
    expect(humanizeWalletError("boom").message).toBe("The wallet could not sign: boom");
  });
});

describe("trimLogs", () => {
  it("keeps head and tail", () => {
    const logs = Array.from({ length: 100 }, (_, i) => `l${i}`);
    const t = trimLogs(logs, 30);
    expect(t).toHaveLength(30);
    expect(t[0]).toBe("l0");
    expect(t.at(-1)).toBe("l99");
    expect(trimLogs(null)).toEqual([]);
  });
});

describe("cluster mismatch errors", () => {
  it("explains a validator that cannot run Phoenix", () => {
    expect(humanizeSimulationError({ err: "InvalidProgramForExecution" })).toMatch(/SOLANA_RPC_URL/);
    expect(humanizeSimulationError({ err: "ProgramAccountNotFound" })).toMatch(/not on this network/);
  });
});

describe("wallet and relay failures seen on devnet (scripts/onchain-devnet.ts)", () => {
  it("tells a wallet with no SOL to add some, not the raw RPC code", () => {
    expect(humanizeSimulationError({ err: "InvalidAccountForFee" })).toMatch(/no SOL/);
    expect(humanizeSimulationError({ err: "Transaction simulation failed: InvalidAccountForFee", logs: [] })).toMatch(/no SOL/);
  });

  it("names a wrong-wallet signature and an expired blockhash refused at send", () => {
    const sig = "failed to send transaction: Transaction signature verification failure";
    expect(humanizeSimulationError({ err: sig, logs: [sig] })).toMatch(/different wallet/);
    expect(humanizeSimulationError({ err: "Blockhash not found", logs: ["Blockhash not found"] })).toMatch(/expired/);
  });
});
