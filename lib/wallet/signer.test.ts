import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The one signer path, with the wallet store and the balance cache stubbed:
 * the checks that run before a wallet is asked, and how each wallet failure
 * comes back.
 */
const wallet = {
  status: "connected" as "connected" | "idle",
  address: "OwnerAddr1111111111111111111111111111111111" as string | null,
  name: "Phantom",
  chains: ["solana:mainnet", "solana:devnet"] as string[],
  caps: { sign: true, signAndSend: true },
  sign: vi.fn(async (tx: Uint8Array) => new Uint8Array([...tx, 1])),
  send: vi.fn(async () => new Uint8Array([9, 9])),
};
let sol: number | null = 1;
/** What a fresh balance read finds (null: the read changes nothing). */
let freshSol: number | null = null;
let reads = 0;

vi.mock("./store", () => ({
  walletSnapshot: () => ({ status: wallet.status, address: wallet.address, name: wallet.name }),
  activeChains: () => wallet.chains,
  canSignCurrent: () => wallet.caps,
  signTransaction: (tx: Uint8Array) => wallet.sign(tx),
  signAndSendTransaction: () => wallet.send(),
}));
vi.mock("./balance", () => ({
  knownSol: () => sol,
  refreshBalances: async () => {
    reads++;
    if (freshSol !== null) sol = freshSol;
  },
}));

const { signWithBrace, signAndSendWithBrace, preflight, MIN_FEE_SOL } = await import("./signer");

const OWNER = "OwnerAddr1111111111111111111111111111111111";
const TX = new Uint8Array([1, 2, 3]);

beforeEach(() => {
  wallet.status = "connected";
  wallet.address = OWNER;
  wallet.chains = ["solana:mainnet", "solana:devnet"];
  wallet.caps = { sign: true, signAndSend: true };
  wallet.sign.mockReset().mockImplementation(async (tx: Uint8Array) => new Uint8Array([...tx, 1]));
  wallet.send.mockReset().mockImplementation(async () => new Uint8Array([9, 9]));
  sol = 1;
  freshSol = null;
  reads = 0;
});

describe("signWithBrace", () => {
  it("signs with the active wallet when every check passes", async () => {
    await expect(signWithBrace(TX, { owner: OWNER })).resolves.toEqual(new Uint8Array([1, 2, 3, 1]));
    expect(wallet.sign).toHaveBeenCalledOnce();
  });

  it("refuses before asking the wallet: none connected, another wallet, wrong network, no SOL", async () => {
    wallet.status = "idle";
    wallet.address = null;
    await expect(signWithBrace(TX)).rejects.toMatchObject({ code: "no-wallet", recovery: "connect" });

    wallet.status = "connected";
    wallet.address = "SomeoneElse111111111111111111111111111111111";
    await expect(signWithBrace(TX, { owner: OWNER })).rejects.toMatchObject({ code: "wrong-wallet", recovery: "switch" });

    wallet.address = OWNER;
    wallet.chains = ["solana:testnet"];
    await expect(signWithBrace(TX, { owner: OWNER })).rejects.toMatchObject({ code: "wrong-network" });

    wallet.chains = [];
    sol = 0;
    await expect(signWithBrace(TX, { owner: OWNER })).rejects.toMatchObject({ code: "insufficient-sol", recovery: "fund" });
    sol = MIN_FEE_SOL / 2;
    await expect(signWithBrace(TX)).rejects.toMatchObject({ code: "insufficient-sol" });

    expect(wallet.sign).not.toHaveBeenCalled();
  });

  it("reads the balance again before refusing, so a deposit just made counts", async () => {
    sol = 0;
    freshSol = 0.02;
    await expect(signWithBrace(TX, { owner: OWNER })).resolves.toEqual(new Uint8Array([1, 2, 3, 1]));
    expect(reads).toBe(1);
    expect(wallet.sign).toHaveBeenCalledOnce();
  });

  it("does not block on an unknown balance", async () => {
    sol = null;
    await expect(signWithBrace(TX)).resolves.toBeInstanceOf(Uint8Array);
  });

  it("turns what the wallet throws into one typed error", async () => {
    wallet.sign.mockRejectedValueOnce({ code: 4001, message: "User rejected the request." });
    await expect(signWithBrace(TX)).rejects.toMatchObject({ code: "rejected", rejected: true });
    wallet.sign.mockRejectedValueOnce(new Error("Wallet is locked"));
    await expect(signWithBrace(TX)).rejects.toMatchObject({ code: "locked", recovery: "unlock" });
    wallet.sign.mockRejectedValueOnce(new Error("Blockhash not found"));
    await expect(signWithBrace(TX)).rejects.toMatchObject({ code: "expired-blockhash", recovery: "rebuild" });
  });

  it("gives up on a wallet that never answers", async () => {
    wallet.sign.mockImplementationOnce(() => new Promise(() => undefined));
    await expect(signWithBrace(TX, { timeoutMs: 20 })).rejects.toMatchObject({ code: "timeout" });
  });

  it("refuses a sign-and-send-only wallet for a relayed transaction", async () => {
    wallet.caps = { sign: false, signAndSend: true };
    await expect(signWithBrace(TX)).rejects.toMatchObject({ code: "unsupported" });
    await expect(signAndSendWithBrace(TX)).resolves.toEqual(new Uint8Array([9, 9]));
  });

  it("refuses a wallet that cannot sign at all", () => {
    wallet.caps = { sign: false, signAndSend: false };
    expect(() => preflight()).toThrow(expect.objectContaining({ code: "unsupported" }));
  });
});
