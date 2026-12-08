import { expect, test, type Page, type Route } from "@playwright/test";
import { walletStep } from "./fixtures/mock-wallet";

/*
 * The World market view (/world/<market>, and the same view in a dialog):
 * header, price line, order book with depth, activity, rules, the ticket's
 * amount checks, the one-time where-you-live step on execute, and Brace AI's
 * summary card.
 *
 * World's reads are answered here (page.route), so these run the same in CI,
 * which has no World key, as on a server with one. The wallet is a test
 * Wallet Standard wallet that signs nothing real; no test presses the final
 * buy, and /api/world/order is refused if anything ever calls it.
 * The last test opens the dialog from the trade page and needs a World key on
 * the server; it is skipped without one.
 */

// A round World never listed (Jan 2, 2026): on a server with a World key the page's
// own first read finds nothing, so the browser's mocked reads below are what shows.
const TICKER = "WXSOL15M-26JAN021400-15";
const OWNER = "E2eWa11et1111111111111111111111111111111111";

const json = (r: Route, status: number, body: unknown) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

function view(now: number) {
  const open = now - 6 * 60_000;
  return {
    ticker: TICKER,
    eventTicker: "WXSOL15M-26JAN021400",
    kind: "round",
    title: "SOL Up or Down · 15 min",
    question: "SOL price up in next 15 mins?",
    yesLabel: "Up",
    noLabel: "Down",
    asset: "SOL",
    windowMin: 15,
    status: "active",
    result: null,
    openTime: open,
    closeTime: open + 15 * 60_000,
    priceToBeat: 59.8388,
    closePrice: null,
    yesBid: 0.6,
    yesAsk: 0.62,
    noBid: 0.38,
    noAsk: 0.4,
    prob: 0.61,
    volumeUsd: 1240.5,
    openInterestUsd: 3314.5,
    rules: [
      "If the Chainlink SOL/USD 60-second time-weighted average price at Dec 8, 2026, 14:15 UTC is at least the Chainlink SOL/USD 60-second time-weighted average price at Dec 8, 2026, 14:00 UTC, then the market resolves to Yes.",
    ],
    settlement: { name: "Chainlink", url: "https://data.chain.link/streams/sol-usd-twap-60s-streams" },
    url: `https://world.xyz/market/${TICKER}`,
    eventUrl: "https://world.xyz/event/WXSOL15M-26JAN021400",
    braceEventId: null,
    book: {
      yes: { bid: 0.6, ask: 0.62, bidQty: 40, askQty: 29.42, at: now },
      no: { bid: 0.38, ask: 0.4, bidQty: 29.42, askQty: 40, at: now },
    },
    history: Array.from({ length: 12 }, (_, i) => ({ t: open + i * 30_000, p: 0.5 + i * 0.01 })),
    spot: Array.from({ length: 6 }, (_, i) => ({ t: open + i * 60_000, p: 59.8 + i * 0.02 })),
    trades: [
      { id: "s1:1", signature: "5e2eFill111111111111111111111111111111111111111111111111111111111111", at: now - 23_000, outcome: "no", action: "buy", price: 0.455, contracts: 2.2, usd: 1 },
      { id: "s2:1", signature: "5e2eFill222222222222222222222222222222222222222222222222222222222222", at: now - 95_000, outcome: "yes", action: "sell", price: 0.6, contracts: 10, usd: 6 },
    ],
    past: [
      { ticker: "WXSOL15M-26JAN021345-15", openTime: open - 15 * 60_000, closeTime: open, result: "down", open: 59.95, close: 59.84 },
      { ticker: "WXSOL15M-26JAN021330-15", openTime: open - 30 * 60_000, closeTime: open - 15 * 60_000, result: "up", open: 59.9, close: 59.95 },
    ],
    siblings: [],
    missing: [],
    asOf: now,
  };
}

const DEPTH = {
  ticker: TICKER,
  outcome: "yes",
  levels: [
    { price: 0.62, contracts: 8.06, usd: 5, cumUsd: 5, cumContracts: 8.06, avg: 0.62 },
    { price: 0.63, contracts: 31.7, usd: 20, cumUsd: 25, cumContracts: 39.76, avg: 0.6288 },
    { price: 0.66, contracts: 113.6, usd: 75, cumUsd: 100, cumContracts: 153.36, avg: 0.652 },
  ],
  top: { ask: 0.62, askQty: 29.42, bid: 0.6, bidQty: 40 },
  asOf: Date.now(),
  refused: [500, 2000],
};

function quote(spend: number, side: "yes" | "no", attested: boolean, now: number) {
  const price = side === "yes" ? 0.63 : 0.41;
  const contracts = spend / price;
  return {
    state: "ok",
    kind: "updown",
    eventId: "world-sol-15",
    eventTicker: "WXSOL15M-26JAN021400",
    marketTicker: TICKER,
    pays: "SOL closes this 15-minute round at or above $59.8388 (Chainlink 60-second average)",
    side,
    options: [],
    payUsd: spend,
    getUsd: Math.round(contracts * 100) / 100,
    contracts,
    price,
    maxContracts: 29.42,
    capped: false,
    wantedUsd: spend,
    priceImpactPct: 0.4,
    slippageBps: 100,
    quotedAt: now,
    staleAt: now + 15_000,
    transaction: null,
    lastValidBlockHeight: null,
    url: `https://world.xyz/market/${TICKER}`,
    executable: attested,
    blockedReason: attested ? null : "Confirm your country of residence to see buy options.",
    needsAttest: !attested,
  };
}

const BRIEF = {
  subject: `world:${TICKER}`,
  state: "fallback",
  summary: "SOL Up or Down · 15 min, World round. World odds, Up: 61% (+11 pts since the open). You hold no SOL on Phoenix, so this round is a standalone bet, not a hedge.",
  facts: [
    { label: "World odds, Up", value: "61% (+11 pts since the open)", wide: true },
    { label: "Price to beat", value: "$59.8388" },
  ],
  hedge: { verdict: "no-position", buy: null, payoutUsd: null, costUsd: null, note: "You hold no SOL on Phoenix, so this round is a standalone bet, not a hedge." },
  risks: ["Settles on Chainlink's 60-second average at the close, not on the last tick or Phoenix's mark."],
  sources: [{ label: "World market data", url: `https://world.xyz/market/${TICKER}` }, { label: "Brace liq-odds model", url: "/docs/MODEL.md" }],
  model: null,
  modelVersion: "test",
  generatedAt: Date.now(),
  ttlSec: 30,
  reason: "Brace AI is off on this deployment, so this is Brace's own summary of the same numbers.",
  askable: false,
};

/** World's reads answered as a live deployment would; the order route refused so nothing can be bought. */
async function world(page: Page, state: { attested: boolean; attests: string[] }) {
  const now = Date.now();
  await page.route(/\/api\/world\/market\/[^/?]+\/depth/, (r) => json(r, 200, DEPTH));
  await page.route(/\/api\/world\/market\/[^/?]+(\?.*)?$/, (r) => json(r, 200, view(now)));
  await page.route(/\/api\/world\/stream/, (r) => r.fulfill({ status: 200, contentType: "text/event-stream", body: "event: ready\ndata: {}\n\n" }));
  await page.route(/\/api\/world\/quote/, (r) => {
    const body = JSON.parse(r.request().postData() ?? "{}") as { spendUsd?: number; side?: string };
    return json(r, 200, quote(body.spendUsd ?? 5, body.side === "short" ? "no" : "yes", state.attested, Date.now()));
  });
  await page.route(/\/api\/world\/order/, (r) => json(r, 403, { error: "e2e: no orders", code: "blocked" }));
  await page.route(/\/api\/world\/positions/, (r) => json(r, 200, { wallet: OWNER, positions: [], at: now }));
  await page.route(/\/api\/trade\/balance/, (r) => json(r, 200, { owner: OWNER, usdc: 120, sol: 0.5 }));
  await page.route(/\/api\/ai\/brief/, (r) => json(r, 200, BRIEF));
  await page.route(/\/api\/markets\/attest/, (r) => {
    if (r.request().method() !== "POST") return r.continue();
    const body = JSON.parse(r.request().postData() ?? "{}") as { country?: string; confirm?: boolean };
    state.attests.push(`${body.country}:${body.confirm}`);
    state.attested = true;
    return json(r, 200, { ipCountry: "IN", attestedCountry: body.country, gate: {} });
  });
}

/** A test wallet: it hands back the bytes it is given. Nothing is broadcast. */
async function testWallet(page: Page) {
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
          signTransaction: async () => {
            throw new Error("e2e wallet signs nothing");
          },
        },
      },
    };
    const register = (api: { register: (w: unknown) => void }) => api.register(wallet);
    window.addEventListener("wallet-standard:app-ready", (e) => register((e as CustomEvent).detail));
    window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
  }, OWNER);
}

/** The ticket's Connect wallet opens Brace's connect modal; pick the test wallet there. */
async function connectTestWallet(page: Page) {
  const modal = await walletStep(page);
  await modal.getByRole("button", { name: /E2E Wallet/ }).click();
  await expect(modal).toBeHidden({ timeout: 5_000 });
}

test.describe("World market view", () => {
  test("shows the round like World's own page: countdown, price to beat, chart, past rounds, book with depth, activity and rules", async ({ page }) => {
    const state = { attested: false, attests: [] as string[] };
    await world(page, state);
    await page.goto(`/world/${TICKER}`);
    const v = page.getByTestId("world-market-view");
    await expect(v).toHaveAttribute("data-state", "ok", { timeout: 20_000 });
    await expect(v.getByRole("heading", { level: 1 })).toHaveText("SOL Up or Down · 15 min");
    await expect(v.getByTestId("world-countdown")).toContainText(/Ends in\s*\d+:\d{2}/);
    await expect(v.getByTestId("world-beat")).toContainText("$59.84");
    await expect(v.getByTestId("world-current")).toContainText("Phoenix mark");
    await expect(v.getByText("Open interest")).toBeVisible();
    await expect(v.getByTestId("world-past").locator("[data-r]")).toHaveCount(2);

    // The book: World's top of book for Up, then the depth World's Order API quotes.
    const bookPanel = v.getByTestId("world-book");
    await expect(bookPanel.getByTestId("world-book-ask")).toContainText("62¢");
    await expect(bookPanel.getByTestId("world-book-bid")).toContainText("60¢");
    await expect(bookPanel).toContainText("Spread 2¢");
    const depth = bookPanel.getByTestId("world-depth");
    await expect(depth.getByRole("row")).toHaveCount(5);
    await expect(depth).toContainText("$100.00");
    await expect(depth).toContainText("World routes no order this size right now");
    await bookPanel.getByRole("button", { name: "Down" }).click();
    await expect(bookPanel.getByTestId("world-book-ask")).toContainText("40¢");

    await v.getByRole("tab", { name: /Activity/ }).click();
    const feed = v.getByTestId("world-activity");
    await expect(feed).toContainText("Bought 2.2 Down");
    await expect(feed).toContainText("$1.00 (45.5¢)");
    await expect(feed).toContainText("Sold 10 Up");

    await v.getByRole("tab", { name: "Rules" }).click();
    const rules = v.getByTestId("world-rules");
    await expect(rules).toContainText("Chainlink SOL/USD 60-second time-weighted average");
    await expect(rules.getByRole("link", { name: /Chainlink/ })).toHaveAttribute("href", /data\.chain\.link/);

    // Brace AI's summary sits in the side column, written without a question; here, the honest fallback.
    const brief = page.getByTestId("brace-brief");
    await expect(brief).toHaveAttribute("data-state", "fallback");
    await expect(brief.getByTestId("brace-brief-text")).toContainText("World odds, Up: 61%");
    await expect(brief).toContainText("Brace AI is off on this deployment");
  });

  test("the ticket checks the amount before it asks World, and prices what it would buy", async ({ page }) => {
    const state = { attested: false, attests: [] as string[] };
    await world(page, state);
    await testWallet(page);
    await page.goto(`/world/${TICKER}`);
    const t = page.getByTestId("world-market-ticket");
    await expect(t).toBeVisible({ timeout: 20_000 });
    const amount = t.getByTestId("world-amount");
    const hint = t.locator("#wm-amount-hint");

    await amount.fill("");
    await expect(t.getByRole("button", { name: "Clear the amount" })).toBeVisible();
    await amount.fill("0.5");
    await expect(hint).toHaveText("The smallest order is $1.00.");
    await amount.fill("30000");
    await expect(hint).toHaveText("Brace takes up to $25,000.00 per order.");

    // Connect the test wallet: its USDC sets Max and bounds the amount.
    await t.getByRole("button", { name: "Connect wallet" }).click();
    await connectTestWallet(page);
    await amount.fill("500");
    await expect(hint).toHaveText("That is more than the $120.00 USDC in your wallet.");
    await t.getByRole("button", { name: "Max" }).click();
    await expect(amount).toHaveValue("$120");

    await t.getByRole("button", { name: "$50" }).click();
    await expect(t.getByTestId("world-to-win")).toHaveText("$79.37", { timeout: 15_000 });
    const sum = t.getByTestId("world-ticket-sum");
    await expect(sum).toContainText("79.37");
    await expect(sum).toContainText("63.0¢");
    await expect(sum).toContainText("Included in price");
    await expect(t.getByTestId("world-execute")).toHaveText("Buy Up · $50.00");

    // Down re-quotes at Down's price.
    await t.getByTestId("world-pick-no").click();
    await expect(t.getByTestId("world-execute")).toHaveText("Buy Down · $50.00", { timeout: 15_000 });
    await expect(t.getByTestId("world-to-win")).toHaveText("$121.95");
  });

  test("asks where you live once, only when you execute, with a searchable country list", async ({ page }) => {
    const state = { attested: false, attests: [] as string[] };
    await world(page, state);
    await testWallet(page);
    await page.goto(`/world/${TICKER}`);
    const t = page.getByTestId("world-market-ticket");
    await expect(t).toBeVisible({ timeout: 20_000 });
    await t.getByRole("button", { name: "Connect wallet" }).click();
    await connectTestWallet(page);
    await t.getByRole("button", { name: "$50" }).click();
    await expect(t.getByTestId("world-eligibility")).toHaveCount(0);

    const go = t.getByTestId("world-execute");
    await expect(go).toHaveText("Buy Up · $50.00", { timeout: 15_000 });
    await go.click();
    const elig = t.getByTestId("world-eligibility");
    await expect(elig).toBeVisible();
    const box = elig.getByRole("combobox", { name: "Country of residence" });
    await expect(box).toBeFocused();

    // A country World does not serve is found, marked, and cannot be confirmed.
    await box.fill("germ");
    await expect(elig.getByRole("option", { name: /Germany/ })).toContainText("World not offered");
    await elig.getByRole("option", { name: /Germany/ }).click();
    await expect(elig).toContainText("World does not serve residents of Germany");
    await expect(elig.getByRole("button", { name: "Confirm and continue" })).toBeDisabled();

    // Search by name, pick with the keyboard, confirm.
    await box.fill("indi");
    await box.press("ArrowDown");
    await box.press("ArrowUp");
    await box.press("Enter");
    await expect(box).toHaveValue("India");
    await elig.getByRole("checkbox").check();
    await elig.getByRole("button", { name: "Confirm and continue" }).click();
    await expect(elig).toHaveCount(0);
    expect(state.attests).toEqual(["IN:true"]);
    // Back to the buy, now executable; this test stops short of it.
    await expect(go).toHaveText("Buy Up · $50.00", { timeout: 15_000 });
    await expect(go).toBeEnabled();
    expect(await page.evaluate(() => localStorage.getItem("brace:residence"))).toBe("IN");
  });

  test("a rolling link and a market Brace does not offer", async ({ page }) => {
    const state = { attested: false, attests: [] as string[] };
    await world(page, state);
    await page.goto("/world/sol-15m");
    await expect(page.getByTestId("world-market-view")).toHaveAttribute("data-state", "ok", { timeout: 20_000 });
    await expect(page.getByTestId("world-market-view").getByRole("group", { name: "Round length" }).getByRole("button", { name: "15m" })).toHaveAttribute("aria-pressed", "true");
    // Not a market Brace offers: the not-found page, and the API refuses it before asking World.
    await page.goto("/world/WXDOGE15M-26DEC081400-15");
    await expect(page.getByTestId("world-market-view")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    expect((await page.request.get("/api/world/market/WXDOGE15M-26DEC081400-15")).status()).toBe(404);
  });

  test("opens from the trade page's World rounds as a dialog, and closes with Escape", async ({ page }) => {
    const status = (await (await page.request.get("/api/world/status")).json()) as { configured: boolean };
    test.skip(!status.configured, "no World key on this server");
    await page.route(/\/api\/world\/order/, (r) => json(r, 403, { error: "e2e: no orders", code: "blocked" }));
    await page.goto("/trade/SOL");
    const card = page.getByTestId("world-rounds");
    await expect(card.getByTestId("world-round").first()).toBeVisible({ timeout: 20_000 });
    await card.locator("[data-testid=world-round] button:enabled").first().click();
    const dialog = page.getByTestId("world-market-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("world-market-view")).toHaveAttribute("data-state", "ok", { timeout: 20_000 });
    await expect(dialog.getByTestId("world-book-ask")).toContainText("¢");
    await expect(dialog.getByTestId("world-market-page-link")).toHaveAttribute("href", /^\/world\/WX/);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });
});
