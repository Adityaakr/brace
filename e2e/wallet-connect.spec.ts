import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Blockhash,
} from "@solana/kit";
import { getAddMemoInstruction } from "@solana-program/memo";
import { installMockWallets, mockWallets, setMockMode, walletStep } from "./fixtures/mock-wallet";

/*
 * Connecting and signing, with scripted Wallet Standard wallets named
 * Phantom and Solflare (e2e/fixtures/mock-wallet.ts). Balances and the relay
 * are mocked; nothing here reaches a real wallet or moves funds. Email
 * sign-in needs a Privy app id and an inbox, so it is checked by hand and
 * by the devnet run (docs/WALLETS.md), not in CI.
 */

const STATE = readFileSync(join(process.cwd(), "lib/phoenix/__fixtures__/state-cross-sol.json"), "utf8");
const OWNER = (JSON.parse(STATE) as { authority: string }).authority;
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** A real unsigned v0 transaction paid by `payer`, for the mocked build to hand the wallet. */
function unsignedTx(payer: string): string {
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(address(payer), m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N" as Blockhash, lastValidBlockHeight: 1n }, m),
    (m) => appendTransactionMessageInstructions([getAddMemoInstruction({ memo: "e2e" })], m),
  );
  return getBase64EncodedWireTransaction(compileTransaction(msg));
}

async function mockBalances(page: Page, sol: number) {
  await page.route(/\/api\/v1\/balances\//, (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ address: r.request().url().split("/").pop(), sol, usdc: 12.5, phoenix: { hasAccount: false, equity: 0, positions: 0 } }),
    }),
  );
}

/** Sign in from the header, through to the modal's wallet step. */
async function openConnect(page: Page) {
  await page.getByRole("banner").getByTestId("sign-in").click();
  return walletStep(page);
}

test.describe("wallets", () => {
  test.describe.configure({ timeout: 60_000 });

  test("connect Phantom from the modal; the header shows the account, wallet type, network and SOL", async ({ page, isMobile }) => {
    // Fixed keys, so the addresses survive the reload below.
    await installMockWallets(page, [
      { name: "Phantom", seed: Buffer.alloc(32, 7).toString("base64") },
      { name: "Solflare", seed: Buffer.alloc(32, 9).toString("base64") },
    ]);
    await mockBalances(page, 0.25);
    await page.goto("/calibration");

    const modal = await openConnect(page);
    await expect(modal.getByRole("heading", { name: "Connect a wallet" })).toBeVisible();
    await expect(modal.getByTestId("wallet-phantom")).toContainText("Detected");
    await expect(modal.getByTestId("wallet-solflare")).toContainText("Detected");
    // Wallets this browser does not have: their own install page (or, on a phone, their app).
    for (const id of ["backpack", "metamask", "nightly"]) await expect(modal.getByTestId(`wallet-${id}`)).toContainText(/Install|Open in app/);
    await expect(modal.getByText(/Solana mainnet/)).toBeVisible();
    await expect(modal.getByText("Brace never holds your keys")).toBeVisible();
    await expect(modal.getByRole("link", { name: "Terms of Service" })).toHaveAttribute("href", "/terms");

    await modal.getByTestId("wallet-phantom").click();
    await expect(modal.getByTestId("connect-success")).toBeVisible();
    await expect(modal).toBeHidden({ timeout: 5_000 });

    const phantom = (await mockWallets(page)).addresses.Phantom;
    const account = page.getByRole("banner").getByTestId("account");
    await expect(account.getByTestId("account-identity")).toHaveText(short(phantom));
    if (!isMobile) await expect(account.getByTestId("account-sol")).toHaveText("0.2500 SOL");

    await account.click();
    const menu = page.getByTestId("account-menu");
    await expect(menu.getByTestId("account-wallet-type")).toHaveText("Phantom · browser wallet");
    await expect(menu.getByTestId("account-network")).toHaveText("Mainnet");
    await menu.getByTestId("copy-address").click();
    await expect(menu.getByTestId("copy-address")).toContainText("Copied");

    // Switch to Solflare: the modal's wallet view, and the header follows.
    await menu.getByTestId("switch-wallet").click();
    await (await walletStep(page)).getByTestId("wallet-solflare").click();
    await expect(page.getByTestId("connect-modal")).toBeHidden({ timeout: 5_000 });
    const solflare = (await mockWallets(page)).addresses.Solflare;
    await expect(account.getByTestId("account-identity")).toHaveText(short(solflare));

    // The account survives a reload (silent reconnect) and disconnects cleanly.
    await page.reload();
    await expect(page.getByRole("banner").getByTestId("account").getByTestId("account-identity")).toHaveText(short(solflare), { timeout: 15_000 });
    await page.getByRole("banner").getByTestId("account").click();
    await page.getByTestId("account-menu").getByTestId("sign-out").click();
    await expect(page.getByRole("banner").getByTestId("sign-in")).toBeVisible();
  });

  test("Log in or sign up: Continue waits for a valid email; Continue with Wallet opens the wallets, and Back keeps the email", async ({ page }) => {
    await installMockWallets(page, [{ name: "Phantom" }]);
    await page.goto("/calibration");
    await page.getByRole("banner").getByTestId("sign-in").click();
    const modal = page.getByTestId("connect-modal");
    await expect(modal).toBeVisible();
    test.skip((await modal.getAttribute("data-step")) !== "start", "email sign-in is off in this build (no Privy app id): the modal opens on the wallets");

    await expect(modal.getByRole("heading", { name: "Log in or sign up" })).toBeVisible();
    const go = modal.getByRole("button", { name: "Continue", exact: true });
    await expect(go).toBeDisabled();
    await modal.getByTestId("email-input").fill("trader@example");
    await expect(go).toBeDisabled();
    await modal.getByTestId("email-input").fill("trader@example.com");
    await expect(go).toBeEnabled();
    await expect(modal.getByTestId("connect-back")).toHaveCount(0);
    await expect(modal.getByRole("link", { name: "Terms of Service" })).toHaveAttribute("href", "/terms");

    await modal.getByTestId("connect-wallets").click();
    await expect(modal.getByRole("heading", { name: "Connect a wallet" })).toBeVisible();
    for (const id of ["phantom", "solflare", "backpack", "metamask", "nightly"]) await expect(modal.getByTestId(`wallet-${id}`)).toBeVisible();
    await expect(modal.getByTestId("wallet-phantom")).toContainText("Detected");
    await modal.getByTestId("connect-back").click();
    await expect(modal.getByTestId("email-input")).toHaveValue("trader@example.com");
    await expect(go).toBeEnabled();
  });

  test("a declined connect says so and the wallet can be chosen again", async ({ page }) => {
    await installMockWallets(page, [{ name: "Phantom" }]);
    await mockBalances(page, 1);
    await page.goto("/calibration");
    const modal = await openConnect(page);
    await setMockMode(page, "Phantom:connect", "reject");
    await modal.getByTestId("wallet-phantom").click();
    await expect(modal.getByTestId("connect-error")).toHaveText(/You declined in Phantom\. Nothing was connected/);
    await setMockMode(page, "Phantom:connect", "approve");
    await modal.getByTestId("wallet-phantom").click();
    await expect(modal).toBeHidden({ timeout: 5_000 });
    await expect(page.getByRole("banner").getByTestId("account")).toBeVisible();
  });

  test("switching wallets waits for the one picked: a decline there never reads as success", async ({ page }) => {
    await installMockWallets(page, [{ name: "Phantom" }, { name: "Solflare" }]);
    await mockBalances(page, 1);
    await page.goto("/calibration");
    const modal = await openConnect(page);
    await modal.getByTestId("wallet-phantom").click();
    await expect(modal).toBeHidden({ timeout: 5_000 });
    const phantom = (await mockWallets(page)).addresses.Phantom;

    // Phantom signs; now pick Solflare and decline it.
    await page.getByRole("banner").getByTestId("account").click();
    await page.getByTestId("account-menu").getByTestId("switch-wallet").click();
    await expect(modal).toBeVisible();
    await setMockMode(page, "Solflare:connect", "reject");
    await modal.getByTestId("wallet-solflare").click();
    await expect(modal.getByTestId("connect-error")).toHaveText(/You declined in Solflare/);
    await expect(modal.getByTestId("connect-success")).toHaveCount(0);
    await expect(modal).toBeVisible();
    await expect(page.getByRole("banner").getByTestId("account").getByTestId("account-identity")).toHaveText(short(phantom));

    // Picking Phantom again, the wallet already signing, and declining there: the decline shows, not success.
    await setMockMode(page, "Phantom:connect", "reject");
    await modal.getByTestId("wallet-phantom").click();
    await expect(modal.getByTestId("connect-error")).toHaveText(/You declined in Phantom/);
    await expect(modal.getByTestId("connect-success")).toHaveCount(0);
    await expect(modal).toBeVisible();
  });

  test("on a phone with no wallet, each wallet opens Brace in its own app", async ({ page, isMobile }) => {
    test.skip(!isMobile, "phones only");
    await page.goto("/calibration");
    const modal = await openConnect(page);
    const phantom = modal.getByTestId("wallet-phantom");
    await expect(phantom).toContainText("Open in app");
    await expect(phantom).toHaveAttribute("href", /^https:\/\/phantom\.app\/ul\/browse\//);
    await expect(modal.getByTestId("wallet-solflare")).toHaveAttribute("href", /^https:\/\/solflare\.com\/ul\/v1\/browse\//);
  });

  test.describe("signing a portfolio Close", () => {
    async function asOwner(page: Page, baseURL: string, sol: number) {
      await page.context().addCookies([{ name: "brace_book", value: OWNER, url: baseURL }]);
      await page.route(/perp-api\.phoenix\.trade\/v1\/trader\/state\//, (r) =>
        r.fulfill({ status: 200, contentType: "application/json", body: STATE, headers: { "access-control-allow-origin": "*" } }),
      );
      const build = {
        transaction: unsignedTx(OWNER),
        lastValidBlockHeight: "1",
        simulation: { ok: true, error: null, rawError: null, logs: ["Program log: ok"], unitsConsumed: 41234 },
        summary: "Sell 0.09 SOL at market, reduce-only.",
        fill: { avgPrice: 66.58, limitPrice: 65.93, complete: true },
        fees: { exchange: 0.0021, builder: 0, networkLamports: 5000 },
        flight: { routed: false, builder: null, feeBps: 0 },
        metrics: { buildMs: 1, rpcCalls: 0, phoenixCalls: 0 },
      };
      await page.route(/\/api\/trade\/build/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(build) }));
      await page.route(/\/api\/trade\/balance/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ owner: OWNER, usdc: 0, sol }) }));
      await mockBalances(page, sol);
      const sent: string[] = [];
      await page.route(/\/api\/trade\/send/, async (r) => {
        sent.push((r.request().postDataJSON() as { transaction: string }).transaction);
        await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ state: "confirmed", signature: "5e2eSignature1111111111111111111111111111111111111111111111111111111", slot: 1 }) });
      });
      return sent;
    }

    async function openClose(page: Page) {
      await page.goto("/portfolio");
      await page.getByTestId("close-position").first().click();
      const sheet = page.getByTestId("tx-sheet");
      await expect(sheet.getByText("Simulation passed")).toBeVisible({ timeout: 20_000 });
      return sheet;
    }

    test("decline, then sign: one signer path, a clear message, a retry that lands", async ({ page, baseURL }) => {
      await installMockWallets(page, [{ name: "Phantom", address: OWNER }]);
      const sent = await asOwner(page, baseURL!, 0.5);
      const sheet = await openClose(page);

      // Not connected: the gate opens the same connect modal.
      await sheet.getByTestId("signer-gate").getByRole("button").click();
      await (await walletStep(page)).getByTestId("wallet-phantom").click();
      await expect(page.getByTestId("connect-modal")).toBeHidden({ timeout: 5_000 });
      await expect(sheet.getByTestId("signer-gate")).toHaveCount(0);

      await setMockMode(page, "Phantom", "reject");
      await sheet.getByRole("button", { name: "Sign and close" }).click();
      await expect(sheet.getByTestId("sign-error")).toHaveText("You declined in your wallet. Nothing was sent.");
      await expect(sheet.getByTestId("sign-error")).toHaveAttribute("data-code", "rejected");
      expect(sent).toHaveLength(0);

      await setMockMode(page, "Phantom", "approve");
      await sheet.getByRole("button", { name: "Review again" }).click();
      await sheet.getByRole("button", { name: "Sign and close" }).click();
      await expect(sheet.getByText("Confirmed on Solana.")).toBeVisible();
      expect(sent).toHaveLength(1);
      expect((await mockWallets(page)).calls.Phantom).toBe(2);
    });

    test("a locked wallet and an empty wallet are named before anything is sent", async ({ page, baseURL }) => {
      await installMockWallets(page, [{ name: "Phantom", address: OWNER }]);
      const sent = await asOwner(page, baseURL!, 0);
      const sheet = await openClose(page);
      await sheet.getByTestId("signer-gate").getByRole("button").click();
      await (await walletStep(page)).getByTestId("wallet-phantom").click();
      await expect(page.getByTestId("connect-modal")).toBeHidden({ timeout: 5_000 });

      // No SOL for the fee: refused before the wallet is asked, with the address to fund.
      await sheet.getByRole("button", { name: "Sign and close" }).click();
      await expect(sheet.getByTestId("sign-error")).toHaveAttribute("data-code", "insufficient-sol");
      await expect(sheet.getByTestId("signer-recovery")).toContainText(`Send about 0.01 SOL to ${short(OWNER)}`);
      expect((await mockWallets(page)).calls.Phantom ?? 0).toBe(0);
      expect(sent).toHaveLength(0);
    });

    test("another wallet than the owner's is told to switch, and the page keeps the account under review", async ({ page, baseURL }) => {
      await installMockWallets(page, [{ name: "Solflare" }]);
      await asOwner(page, baseURL!, 0.5);
      const sheet = await openClose(page);
      await sheet.getByTestId("signer-gate").getByRole("button").click();
      await (await walletStep(page)).getByTestId("wallet-solflare").click();
      await expect(page.getByTestId("connect-modal")).toBeHidden({ timeout: 5_000 });
      await expect(sheet.getByTestId("signer-gate")).toContainText(`but this account belongs to ${short(OWNER)}`);
      await expect(sheet.getByTestId("signer-gate").getByRole("button", { name: "Switch wallet" })).toBeVisible();
      // While the review is open the page's account stays the owner's: the sheet is not re-rendered away.
      const book = async () => decodeURIComponent((await page.context().cookies(baseURL!)).find((c) => c.name === "brace_book")?.value ?? "");
      await page.waitForTimeout(1_500);
      expect(await book()).toBe(OWNER);
      await expect(sheet.getByTestId("signer-gate")).toBeVisible();
      // Closing the review hands the page to the wallet that now signs.
      await sheet.getByRole("button", { name: "Close", exact: true }).click();
      const solflare = (await mockWallets(page)).addresses.Solflare;
      await expect.poll(book).toBe(solflare);
    });
  });
});
