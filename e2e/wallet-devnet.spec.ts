import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { installMockWallets, walletStep } from "./fixtures/mock-wallet";

/*
 * Real devnet transactions through Brace's one signer path, with scripted
 * Wallet Standard wallets named Phantom and Solflare that hold real devnet
 * keys. Runs only when asked: E2E_DEVNET_WALLETS names a JSON file
 * {"phantom": {"seed": base64, "address": ...}, "solflare": {...}} whose
 * wallets hold a little devnet SOL, and the server under test was built with
 * NEXT_PUBLIC_TIMEOUT_NETWORK=devnet and SOLANA_RPC_URL pointing at devnet.
 * Each wallet runs the account menu's "Test signing": Brace builds a memo
 * transaction, the wallet signs it, Brace relays it, devnet confirms it.
 */
const file = process.env.E2E_DEVNET_WALLETS;
const wallets = file ? (JSON.parse(readFileSync(file, "utf8")) as Record<"phantom" | "solflare", { seed: string; address: string }>) : null;
const RPC = process.env.E2E_DEVNET_RPC ?? "https://api.devnet.solana.com";

test.describe("devnet signing", () => {
  test.skip(!wallets, "set E2E_DEVNET_WALLETS to run against devnet");
  test.describe.configure({ timeout: 120_000 });

  for (const name of ["Phantom", "Solflare"] as const) {
    test(`${name} signs a devnet transaction that lands`, async ({ page }, info) => {
      test.skip(info.project.name !== "desktop", "one run per wallet is enough");
      const w = wallets![name.toLowerCase() as "phantom" | "solflare"];
      await installMockWallets(page, [{ name, seed: w.seed }]);
      await page.goto("/calibration");
      await page.getByRole("banner").getByTestId("sign-in").click();
      await (await walletStep(page)).getByTestId(`wallet-${name.toLowerCase()}`).click();
      await expect(page.getByTestId("connect-modal")).toBeHidden({ timeout: 10_000 });

      const account = page.getByRole("banner").getByTestId("account");
      await account.click();
      const menu = page.getByTestId("account-menu");
      await expect(menu.getByTestId("account-network")).toHaveText("Devnet");
      await menu.getByTestId("test-signing").click();
      const link = menu.getByTestId("test-signing-tx");
      await expect(link).toBeVisible({ timeout: 90_000 });
      const href = (await link.getAttribute("href"))!;
      const signature = href.split("/tx/")[1].split("?")[0];
      expect(href).toContain("cluster=devnet");

      // Devnet itself says it landed, signed by this wallet.
      const res = await fetch(RPC, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: [signature, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }] }),
      });
      const tx = (await res.json()) as { result: { meta: { err: unknown }; transaction: { message: { accountKeys: string[] } } } | null };
      expect(tx.result?.meta.err).toBeNull();
      expect(tx.result?.transaction.message.accountKeys[0]).toBe(w.address);
      info.annotations.push({ type: "devnet-signature", description: `${name} ${w.address} ${signature}` });
      console.log(`[devnet] ${name} ${w.address} ${signature}`);
    });
  }
});
