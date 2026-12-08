import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

/*
 * The account a trader opened a small cross SOL long on, as Phoenix returned
 * it (owner anonymised). The browser's Phoenix reads and Brace's build
 * endpoint are mocked: nothing here can sign or move funds.
 */
const STATE = readFileSync(join(process.cwd(), "lib/phoenix/__fixtures__/state-cross-sol.json"), "utf8");
const OWNER = (JSON.parse(STATE) as { authority: string }).authority;
const BUILD = {
  transaction: "AA==",
  lastValidBlockHeight: "1",
  simulation: { ok: true, error: null, rawError: null, logs: ["Program log: ok"], unitsConsumed: 41234 },
  summary: "Sell 0.09 SOL at market, reduce-only.",
  fill: { avgPrice: 66.58, limitPrice: 65.93, complete: true },
  fees: { exchange: 0.0021, builder: 0, networkLamports: 5000 },
  flight: { routed: false, builder: null, feeBps: 0 },
  metrics: { buildMs: 1, rpcCalls: 0, phoenixCalls: 0 },
};

async function asOwner(page: Page, baseURL: string, phoenix: "ok" | "throttled" = "ok") {
  await page.context().addCookies([{ name: "brace_book", value: OWNER, url: baseURL }]);
  await page.route(/perp-api\.phoenix\.trade\/v1\/trader\/state\//, (r) =>
    phoenix === "ok"
      ? r.fulfill({ status: 200, contentType: "application/json", body: STATE, headers: { "access-control-allow-origin": "*" } })
      : r.fulfill({ status: 429, contentType: "application/json", body: '{"error":"rate_limited"}', headers: { "access-control-allow-origin": "*", "retry-after": "30" } }),
  );
  // Brace's server copy, the second source when the browser cannot read Phoenix: down too when Phoenix is throttled.
  await page.route(/\/api\/portfolio\/state/, (r) =>
    phoenix === "ok" ? r.fallback() : r.fulfill({ status: 502, contentType: "application/json", body: '{"error":"Phoenix is not answering Brace either."}' }),
  );
  await page.route(/\/api\/trade\/build/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(BUILD) }));
  await page.route(/\/api\/trade\/balance/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ owner: OWNER, usdc: 0, sol: 0.04 }) }));
}

test.describe("portfolio: a small cross SOL long", () => {
  // Cold server data (markets, calendar, Phoenix reads) on the first render of each page.
  test.describe.configure({ timeout: 60_000 });
  test("shows the position as a card with every figure, live", async ({ page, baseURL }) => {
    await asOwner(page, baseURL!);
    await page.goto("/portfolio");
    const card = page.getByTestId("position-card").first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card.getByText("SOL", { exact: true })).toBeVisible();
    await expect(card.getByText(/Long \d+\.\dx/)).toBeVisible();
    await expect(card.getByText("0.0900 SOL")).toBeVisible();
    await expect(card.getByText("67.040")).toBeVisible();
    await expect(card.getByText("57.090")).toBeVisible();
    await expect(card.getByText(/−14\.\d% away/)).toBeVisible();
    await expect(card.getByText("Liq odds through")).toBeVisible();
    await expect(page.getByTestId("withdrawable")).toHaveText("$0.72");
    await expect(page.getByText("−$0.04 unrealized", { exact: true })).toBeVisible();
    await expect(page.getByText(/−\$0\.00/)).toHaveCount(0);
  });

  test("Close simulates first and asks for the owner's wallet before signing", async ({ page, baseURL }) => {
    await asOwner(page, baseURL!);
    await page.goto("/portfolio");
    await page.getByTestId("close-position").first().click();
    const sheet = page.getByTestId("tx-sheet");
    await expect(sheet.getByText("Simulation passed")).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Connect the wallet to sign" })).toBeDisabled();
    await expect(sheet.getByText(/Connect the wallet that owns|Sign in with the wallet that owns/)).toBeVisible();
  });

  test("Withdraw opens with what can be withdrawn, Max and the SOL needed", async ({ page, baseURL }) => {
    await asOwner(page, baseURL!);
    await page.goto("/portfolio");
    await expect(page.getByTestId("withdrawable")).toHaveText("$0.72", { timeout: 20_000 });
    await page.getByTestId("withdraw").click();
    const d = page.getByTestId("funds-dialog");
    await expect(d.getByTestId("funds-withdrawable")).toHaveText("$0.72");
    await d.getByRole("button", { name: "Max" }).click();
    await expect(d.getByTestId("funds-amount")).toHaveValue("0.71");
    await expect(d.getByText("SOL for network fees")).toBeVisible();
    await d.getByTestId("funds-amount").fill("5");
    await expect(d.getByText(/more than you can withdraw now/)).toBeVisible();
    await expect(d.getByTestId("funds-review")).toBeDisabled();
    await d.getByRole("button", { name: "Max" }).click();
    await d.getByTestId("funds-review").click();
    await expect(d.getByText("Simulation passed")).toBeVisible();
  });

  test("the header shows the account with sign out, and sign out forgets it", async ({ page, baseURL }) => {
    await asOwner(page, baseURL!);
    await page.goto("/portfolio");
    const account = page.getByRole("banner").getByTestId("account");
    await expect(account).toContainText(`${OWNER.slice(0, 4)}…${OWNER.slice(-4)}`);
    await account.click();
    await page.getByRole("banner").getByTestId("sign-out").click();
    await expect(page.getByRole("heading", { name: "Sign in to see your account" })).toBeVisible({ timeout: 20_000 });
  });

  test("a throttled Phoenix says so instead of showing an empty account", async ({ page, baseURL }) => {
    await asOwner(page, baseURL!, "throttled");
    await page.goto("/portfolio");
    // The server may have read the account itself; if not, the browser's read is throttled and says so.
    const card = page.getByTestId("position-card");
    const busy = page.getByText(/rate-limiting/).first();
    await expect(card.or(busy).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Phoenix answered 429")).toHaveCount(0);
  });

  test("the trade terminal offers Withdraw for the account on screen", async ({ page, baseURL, isMobile }) => {
    test.skip(isMobile, "the account panel is a desktop column");
    test.setTimeout(60_000);
    await asOwner(page, baseURL!);
    await page.goto("/trade/SOL");
    await expect(page.getByTestId("terminal-withdraw")).toBeEnabled({ timeout: 20_000 });
    await page.getByTestId("terminal-withdraw").click();
    await expect(page.getByRole("dialog", { name: /Withdraw USDC/ })).toBeVisible();
  });
});
