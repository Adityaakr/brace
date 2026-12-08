import { describe, expect, it } from "vitest";
import { describeSimError } from "./tx";

describe("describeSimError", () => {
  it("names Timeout's own program errors", () => {
    expect(describeSimError({ InstructionError: [2, { Custom: 6007 }] }, null)).toMatch(/^TooEarly: /);
    expect(describeSimError({ InstructionError: [2, { Custom: 6013 }] }, null)).toMatch(/^WrongAuthority: /);
  });

  it("turns a transaction-level error into the trade flow's sentence (the arm route shows it)", () => {
    // Before Dec 8 2026 an arm from a wallet with no SOL showed "InvalidAccountForFee".
    expect(describeSimError("InvalidAccountForFee", null)).toMatch(/no SOL/);
    expect(describeSimError("BlockhashNotFound", null)).toMatch(/expired/);
  });

  it("keeps the last error log line when nothing maps", () => {
    expect(describeSimError({ InstructionError: [0, "InvalidAccountData"] }, ["Program x invoke [1]", "Program x failed: invalid account data"])).toBe(
      "Program x failed: invalid account data",
    );
  });
});
