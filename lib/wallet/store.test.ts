import { describe, expect, it } from "vitest";
import { SignerError } from "./errors";
import { attachExternalWallet, disconnect, signTransaction, walletSnapshot } from "./store";

const A = "9Wb7rRosaUSnjNxiLwwGWEFcDNPdtRweUACmf2LYtwSc";
const B = "Esoxhtg6zzEEVrxSMv6ak7LtU8UdmrmjHpTsreiVSsz8";
const embedded = (address: string, onSign: () => void = () => undefined) => ({
  name: "Brace wallet",
  address,
  async signTransaction(tx: Uint8Array) {
    onSign();
    return tx;
  },
});

/** The store signs only with the wallet the caller's checks approved. */
describe("wallet store: the signer the checks approved", () => {
  it("signs when the approved wallet is still the signer", async () => {
    attachExternalWallet(embedded(A));
    await expect(signTransaction(new Uint8Array([1]), A)).resolves.toEqual(new Uint8Array([1]));
    attachExternalWallet(null);
  });

  it("refuses, without asking the wallet, when the signer changed or signed out in between", async () => {
    let asked = 0;
    attachExternalWallet(embedded(B, () => asked++));
    const changed = await signTransaction(new Uint8Array([1]), A).catch((e: unknown) => e);
    expect(changed).toBeInstanceOf(SignerError);
    expect((changed as SignerError).code).toBe("wrong-wallet");

    await disconnect();
    expect(walletSnapshot().address).toBeNull();
    const gone = await signTransaction(new Uint8Array([1]), B).catch((e: unknown) => e);
    expect((gone as SignerError).code).toBe("no-wallet");
    expect(asked).toBe(0);
  });
});
