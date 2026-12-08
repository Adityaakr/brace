import { describe, expect, it } from "vitest";
import { SignerError, signerError, toSignerError } from "./errors";

describe("toSignerError", () => {
  it("reads a decline from Phantom, Solflare, Backpack and Privy", () => {
    for (const e of [
      { code: 4001, message: "User rejected the request." },
      new Error("User rejected the request."),
      new Error("User rejected request"),
      "Transaction cancelled",
      new Error("exited_auth_flow"),
      new Error("User closed the modal"),
    ]) {
      const err = toSignerError(e);
      expect(err.code, String(JSON.stringify(e))).toBe("rejected");
      expect(err.rejected).toBe(true);
      expect(err.message).toMatch(/Nothing was sent/);
      expect(err.recovery).toBe("retry");
    }
  });

  it("does not read a decline, or a lock, into text that only contains the word", () => {
    expect(toSignerError(new Error("Transaction rejected: Blockhash not found")).code).toBe("expired-blockhash");
    const sim = toSignerError(new Error("Program log: Instruction: CancelOrder failed: custom program error: 0x1771"));
    expect(sim.code).toBe("failed");
    expect(sim.rejected).toBe(false);
    expect(toSignerError(new Error("Popup blocked by the browser")).code).not.toBe("locked");
    expect(toSignerError(new Error("Request blocked: site flagged")).code).not.toBe("locked");
    expect(toSignerError(new Error("Approval Denied")).code).toBe("rejected");
    expect(toSignerError(new Error("The user rejected the request")).code).toBe("rejected");
  });

  it("names an expired blockhash and offers a rebuild", () => {
    for (const raw of ["Blockhash not found", "TransactionExpiredBlockheightExceededError: block height exceeded", "transaction has expired"]) {
      const err = toSignerError(new Error(raw));
      expect(err.code).toBe("expired-blockhash");
      expect(err.recovery).toBe("rebuild");
    }
  });

  it("names missing SOL and offers funding", () => {
    for (const raw of ["insufficient lamports 0, need 5000", "InsufficientFundsForFee", "Attempt to debit an account but found no record of a prior credit."]) {
      const err = toSignerError(new Error(raw));
      expect(err.code).toBe("insufficient-sol");
      expect(err.recovery).toBe("fund");
      expect(err.message).toMatch(/SOL/);
    }
  });

  it("names a wrong network, a locked wallet, a disconnect and a timeout", () => {
    expect(toSignerError(new Error("Unsupported chain: solana:devnet")).code).toBe("wrong-network");
    expect(toSignerError(new Error("Wallet is locked")).code).toBe("locked");
    expect(toSignerError(new Error("WalletNotReadyError")).code).toBe("locked");
    expect(toSignerError({ code: 4100, message: "The requested method and/or account has not been authorized by the user." }).code).toBe("no-wallet");
    expect(toSignerError(new Error("Wallet not connected.")).code).toBe("no-wallet");
    expect(toSignerError(new Error("Request timed out")).code).toBe("timeout");
  });

  it("passes a SignerError through and keeps unknown text, trimmed", () => {
    const own = signerError("wrong-wallet", "custom");
    expect(toSignerError(own)).toBe(own);
    const err = toSignerError("boom");
    expect(err).toBeInstanceOf(SignerError);
    expect(err.code).toBe("failed");
    expect(err.message).toBe("The wallet could not sign: boom");
    expect(toSignerError(new Error("x".repeat(400))).message.length).toBeLessThan(200);
  });
});
