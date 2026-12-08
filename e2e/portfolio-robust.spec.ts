import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import { walletStep } from "./fixtures/mock-wallet";

/*
 * The portfolio never hides a position: one failing source, a browser that
 * cannot reach Phoenix, a wallet switch and a transaction that Phoenix has
 * not shown yet each get an honest state, never an empty list. The
 * browser's Phoenix reads and Brace's own endpoints are mocked; the one
 * signing wallet is a test double that signs mock bytes only, and the relay
 * is mocked, so nothing here can sign or move real funds.
 */
type State = { authority: string; slot: number; snapshot: { subaccounts: { positions?: unknown[]; orders?: unknown[]; margin?: { positions?: Record<string, unknown> } }[] } };
const STATE = JSON.parse(readFileSync(join(process.cwd(), "lib/phoenix/__fixtures__/state-cross-sol.json"), "utf8")) as State;
const OWNER = STATE.authority;
/** A second wallet Phoenix has no account for, so the server's own read of it is empty and the browser mock decides. */
const OWNER2 = "So11111111111111111111111111111111111111112";
const CORS = { "access-control-allow-origin": "*" };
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

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
/** The same account after the SOL long closed, at a later slot. */
function closed(slot: number): State {
  const s = clone(STATE);
  s.slot = slot;
  for (const sub of s.snapshot.subaccounts) {
    sub.positions = [];
    if (sub.margin) sub.margin.positions = {};
  }
  return s;
}
/** The fixture as another wallet holding ETH instead of SOL. */
function ethFor(owner: string): State {
  const s = JSON.parse(JSON.stringify(STATE).replaceAll('"SOL"', '"ETH"')) as State;
  s.authority = owner;
  return s;
}
/** The fixture with one resting SOL bid. */
function withOrder(): State {
  const s = clone(STATE);
  s.snapshot.subaccounts[0]!.orders = [
    {
      symbol: "SOL",
      orders: [{ orderSequenceNumber: "18446744073633316199", side: "bid", orderType: "limit", priceTicks: "6000", priceUsd: "60", sizeRemainingLots: "5", initialSizeLots: "5", reduceOnly: false, isStopLoss: false, isConditionalOrder: false, status: "active" }],
    },
  ];
  return s;
}

const json = (r: Route, status: number, body: unknown, headers: Record<string, string> = {}) =>
  r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body), headers: { ...CORS, ...headers } });

interface Mocks {
  /** What the browser's own Phoenix read gets, per owner: a body, an HTTP status, or "down" (network error). */
  phoenix: (owner: string) => State | number | "down";
  /** Brace's server copy (/api/portfolio/state). */
  server?: (owner: string) => { state: State; fetchedAt: number; stale: boolean } | number;
}

async function mock(page: Page, m: Mocks) {
  await page.route(/perp-api\.phoenix\.trade\/v1\/trader\/state\//, (r) => {
    const owner = r.request().url().split("/").pop()!;
    const a = m.phoenix(owner);
    if (a === "down") return r.abort("failed");
    return typeof a === "number" ? json(r, a, { error: a === 429 ? "rate_limited" : "upstream" }) : json(r, 200, a);
  });
  await page.route(/\/api\/portfolio\/state/, (r) => {
    const owner = new URL(r.request().url()).searchParams.get("owner") ?? "";
    const a = m.server ? m.server(owner) : 502;
    return typeof a === "number" ? json(r, a, { error: "no copy" }) : json(r, 200, a);
  });
  await page.route(/\/api\/trade\/build/, (r) => json(r, 200, BUILD));
  await page.route(/\/api\/trade\/balance/, (r) => json(r, 200, { owner: OWNER, usdc: 0, sol: 0.04 }));
}

async function as(page: Page, baseURL: string, owner: string) {
  await page.context().addCookies([{ name: "brace_book", value: owner, url: baseURL }]);
}

test.describe("portfolio: a position never goes missing", () => {
  // Cold server data (markets, calendar, Phoenix reads) on the first render of each page.
  test.describe.configure({ timeout: 60_000 });

  test("World and Timeout failing do not hide the Phoenix position; each says so with a retry", async ({ page, baseURL }) => {
    await as(page, baseURL!, OWNER);
    await mock(page, { phoenix: () => STATE });
    await page.route(/\/api\/world\/positions/, (r) => json(r, 502, { error: "World is not answering right now.", code: "upstream" }));
    await page.route(/\/api\/timeout\/plays/, (r) => json(r, 502, { error: "Could not reach Solana. Try again in a moment." }));
    await page.goto("/portfolio");
    await expect(page.getByTestId("position-card").first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("world-positions-stale")).toContainText("World is not answering");
    await expect(page.getByTestId("world-positions-stale").getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(page.getByTestId("protection-failed")).toContainText("Could not check this wallet's Timeout plays");
  });

  test("a Timeout play shows next to the position, with its network and play account", async ({ page, baseURL }) => {
    await as(page, baseURL!, OWNER);
    await mock(page, { phoenix: () => STATE });
    // The shape /api/timeout/plays answers on a devnet deployment (bigints as strings): a play that has cut and waits to restore.
    const opens = Math.floor(Date.now() / 1000) + 3_600;
    const play = { address: "4ATfvjdGsHzevbna9UV9q2jdZkous1dga5taW7UWfAUW", account: { side: "long", windowStart: String(opens - 1_800), windowEnd: String(opens) }, phase: { phase: "waiting-restore", opensAt: String(opens) } };
    await page.route(/\/api\/timeout\/plays/, (r) => json(r, 200, { network: "devnet", owner: OWNER, plays: [play] }));
    await page.goto("/portfolio");
    const row = page.getByTestId("timeout-play");
    await expect(row).toContainText("long position · cut; restores from", { timeout: 20_000 });
    await expect(row.getByText("devnet", { exact: true })).toBeVisible();
    await expect(row.getByRole("link", { name: /play account/ })).toHaveAttribute("href", `https://explorer.solana.com/address/${play.address}?cluster=devnet`);
    await expect(page.getByTestId("position-card").first()).toBeVisible();
  });

  test("a browser that cannot reach Phoenix still sees its positions, through Brace's server", async ({ page, baseURL }) => {
    await as(page, baseURL!, OWNER);
    await mock(page, { phoenix: () => "down", server: () => ({ state: STATE, fetchedAt: Date.now(), stale: false }) });
    await page.goto("/portfolio");
    const card = page.getByTestId("position-card").first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card.getByText("0.0900 SOL")).toBeVisible();
    await expect(page.getByTestId("positions-stale")).toHaveCount(0);
  });

  test("an older server copy is labelled with its read time", async ({ page, baseURL }) => {
    await as(page, baseURL!, OWNER);
    await mock(page, { phoenix: () => 503, server: () => ({ state: STATE, fetchedAt: Date.now() - 4 * 60_000, stale: true }) });
    await page.goto("/portfolio");
    await expect(page.getByTestId("position-card").first()).toBeVisible({ timeout: 20_000 });
    const stale = page.getByTestId("positions-stale");
    await expect(stale).toContainText("last copy Brace's server read");
    await expect(stale).toContainText("as read at");
    await expect(stale.getByRole("button", { name: "Retry now" })).toBeVisible();
  });

  test("with Phoenix and Brace both failing it says it is checking, and Retry brings the position", async ({ page, baseURL }) => {
    let up = false;
    await as(page, baseURL!, OWNER);
    await mock(page, { phoenix: () => (up ? STATE : 500) });
    await page.goto("/portfolio");
    // The server's own read decides which: it saw an empty account ("checking"), or it failed too ("could not load").
    const failing = page.getByTestId("positions-empty").or(page.getByTestId("positions-error"));
    await expect(failing).toContainText(/Checking your positions|Could not load your Phoenix positions/, { timeout: 20_000 });
    await expect(failing).toContainText("Phoenix's API is having trouble");
    up = true;
    await failing.getByRole("button", { name: "Retry now" }).click();
    await expect(page.getByTestId("position-card").first()).toBeVisible({ timeout: 10_000 });
  });

  test("when Phoenix starts failing the positions stay, with their read time", async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    let up = true;
    await as(page, baseURL!, OWNER);
    await mock(page, { phoenix: () => (up ? STATE : 429) });
    await page.goto("/portfolio");
    const card = page.getByTestId("position-card").first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    up = false;
    // The next poll (every 20 s) fails: the card stays, the read time shows.
    await expect(page.getByTestId("positions-stale")).toContainText("rate-limiting", { timeout: 30_000 });
    await expect(card).toBeVisible();
    up = true;
    await page.getByTestId("positions-stale").getByRole("button", { name: "Retry now" }).click();
    await expect(page.getByTestId("positions-stale")).toHaveCount(0, { timeout: 10_000 });
    await expect(card).toBeVisible();
  });

  test("a wallet switch shows only the new wallet's positions", async ({ page, baseURL }) => {
    await as(page, baseURL!, OWNER);
    await mock(page, { phoenix: (o) => (o === OWNER2 ? ethFor(OWNER2) : STATE) });
    await page.goto("/portfolio");
    await expect(page.getByRole("article", { name: "SOL long position" })).toBeVisible({ timeout: 20_000 });
    // What the sign-in bridge does when the trader picks another wallet: save it as the book, refresh the page.
    await as(page, baseURL!, OWNER2);
    await page.evaluate(() => {
      window.dispatchEvent(new Event("brace:book"));
      window.dispatchEvent(new Event("brace:refresh"));
    });
    // The previous wallet's position goes at once, before the new wallet's page arrives.
    await expect(page.getByRole("article", { name: "SOL long position" })).toHaveCount(0, { timeout: 3_000 });
    // The page renders again on the server for the new wallet (cold Phoenix reads): allow for it under load.
    await expect(page.getByRole("article", { name: "ETH long position" })).toBeVisible({ timeout: 40_000 });
    await expect(page.getByRole("article", { name: "SOL long position" })).toHaveCount(0);
    await expect(page.getByTitle(OWNER2).first()).toBeVisible();
  });

  test("Close: confirmed on Solana, then the card goes once Phoenix shows it", async ({ page, baseURL }) => {
    const SLOT = STATE.slot + 50;
    let sent = false;
    await as(page, baseURL!, OWNER);
    // A test wallet for the owner: it returns the (mock) bytes it is given, nothing is broadcast.
    await page.addInitScript((owner: string) => {
      const account = { address: owner, publicKey: new Uint8Array(32), chains: ["solana:mainnet"], features: ["solana:signTransaction"], label: "e2e" };
      const wallet = {
        version: "1.0.0",
        name: "E2E Wallet",
        icon: "data:image/svg+xml;base64,PHN2Zy8+",
        chains: ["solana:mainnet"],
        accounts: [account],
        features: {
          "standard:connect": { version: "1.0.0", connect: async () => ({ accounts: [account] }) },
          "standard:events": { version: "1.0.0", on: () => () => undefined },
          "solana:signTransaction": {
            version: "1.0.0",
            supportedTransactionVersions: ["legacy", 0],
            signTransaction: async (...inputs: { transaction: Uint8Array }[]) => inputs.map((i) => ({ signedTransaction: i.transaction })),
          },
        },
      };
      const register = (api: { register: (w: unknown) => void }) => api.register(wallet);
      window.addEventListener("wallet-standard:app-ready", (e) => register((e as CustomEvent).detail));
      window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
    }, OWNER);
    await mock(page, { phoenix: () => (sent ? closed(SLOT + 1) : STATE) });
    // The signer refuses before asking the wallet when it holds no SOL for the fee: give the fixture owner some.
    await page.route(/\/api\/v1\/balances\//, (r) => json(r, 200, { address: OWNER, sol: 0.5, usdc: 0, phoenix: { hasAccount: true, equity: 0, positions: 1 } }));
    await page.route(/\/api\/trade\/send/, (r) => {
      sent = true;
      return json(r, 200, { state: "confirmed", signature: "5e2eTestSignature1111111111111111111111111111111111111111111111111111111111", slot: SLOT });
    });
    await page.goto("/portfolio");
    await page.getByTestId("close-position").first().click();
    const sheet = page.getByTestId("tx-sheet");
    await expect(sheet.getByText("Simulation passed")).toBeVisible();
    // Connect the owner's (test) wallet from the sheet, as a trader would: the gate opens the connect modal.
    await sheet.getByTestId("signer-gate").getByRole("button").click();
    const modal = await walletStep(page);
    await modal.getByRole("button", { name: /E2E Wallet/ }).click();
    await expect(modal).toBeHidden({ timeout: 5_000 });
    await sheet.getByRole("button", { name: "Sign and close" }).click();
    const note = page.getByTestId("sync-note");
    await expect(note).toContainText("confirmed", { timeout: 10_000 });
    await expect(note).toHaveAttribute("data-state", "shown", { timeout: 20_000 });
    await expect(page.getByTestId("position-card")).toHaveCount(0);
    await expect(page.getByTestId("positions-empty")).toContainText("No open positions.");
  });

  test("open orders are live from Phoenix, with cancel", async ({ page, baseURL }) => {
    await as(page, baseURL!, OWNER);
    await mock(page, { phoenix: () => withOrder() });
    await page.goto("/portfolio?tab=orders");
    const table = page.getByTestId("orders-live");
    await expect(table).toBeVisible({ timeout: 20_000 });
    await expect(table.getByText("SOL")).toBeVisible();
    await expect(table.getByText(/^60\.0+$/)).toBeVisible();
    await table.getByTestId("order-cancel").click();
    await expect(page.getByTestId("tx-sheet").getByText("Simulation passed")).toBeVisible();
  });

  test("the portfolio's API: market specs for a late market, Phoenix's state through Brace", async ({ request }) => {
    const m = await request.get("/api/portfolio/markets?symbols=SOL,NOPECOIN");
    expect(m.status()).toBe(200);
    const j = (await m.json()) as { specs: [string][]; unknown: string[] };
    expect(j.specs.map((r) => r[0])).toEqual(["SOL"]);
    expect(j.unknown).toEqual(["NOPECOIN"]);
    expect((await request.get("/api/portfolio/markets?symbols=../etc")).status()).toBe(400);
    expect((await request.get("/api/portfolio/state?owner=nope")).status()).toBe(400);
  });
});
