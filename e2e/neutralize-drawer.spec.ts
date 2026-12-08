import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

/*
 * The terminal's Neutralize dialog on the small cross SOL long from
 * portfolio.spec.ts. The browser's Phoenix read is mocked with that account;
 * /api/trade/seed returns e2e/fixtures/neutralize-seed.json, which
 * toTicketSeed built from the same account, the bundled market snapshot, the
 * Fed release and a live SOL book. Its release times are shifted so the Fed
 * print is always four days out. Nothing here can sign or move funds.
 */
const WORLD_PENDING = "World quotes are off on this deployment: no World API key is set.";
const STATE = readFileSync(join(process.cwd(), "lib/phoenix/__fixtures__/state-cross-sol.json"), "utf8");
const OWNER = (JSON.parse(STATE) as { authority: string }).authority;
const SEED = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/neutralize-seed.json"), "utf8")) as {
  seed: { event: { releaseAt: number } };
  events: { releaseAt: number }[];
  now: number;
};

function shiftedSeed() {
  const shift = Date.now() + 4 * 86_400_000 - SEED.seed.event.releaseAt;
  return {
    ...SEED,
    seed: { ...SEED.seed, event: { ...SEED.seed.event, releaseAt: SEED.seed.event.releaseAt + shift } },
    events: SEED.events.map((e) => ({ ...e, releaseAt: e.releaseAt + shift })),
    now: Date.now(),
  };
}

async function openDrawer(page: Page, baseURL: string, button: "Neutralize" | "Fix my odds" = "Neutralize", path = "/trade/SOL") {
  await page.context().addCookies([{ name: "brace_book", value: OWNER, url: baseURL }]);
  await page.route(/perp-api\.phoenix\.trade\/v1\/trader\/state\//, (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: STATE, headers: { "access-control-allow-origin": "*" } }),
  );
  await page.route(/\/api\/trade\/seed/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(shiftedSeed()) }));
  // The Fed hedge quotes on World (lib/world/cover); answer as a deployment without a World key does.
  await page.route(/\/api\/world\/quote/, (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ state: "unavailable", kind: "hedge", eventId: "fed-2026-12-09", reason: WORLD_PENDING, fallback: null }),
    }),
  );
  await page.route(/\/api\/markets\/quote/, (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ tickets: [], gate: {}, venues: [], cost: { upstreamCalls: 0, cacheHits: 0, ms: 0 }, skipped: [{ kind: "hedge", reason: "No venue lists a contract for this yet." }] }),
    }),
  );
  await page.goto(path);
  const btn = page.getByRole("button", { name: button, exact: true }).first();
  await btn.scrollIntoViewIfNeeded({ timeout: 30_000 });
  await btn.click();
  const dialog = page.getByRole("dialog", { name: /Neutralize SOL long/ });
  await expect(dialog.getByRole("tablist", { name: "Neutralize method" })).toBeVisible({ timeout: 20_000 });
  // Measure the settled layout, not a frame of the open animation. Only finite,
  // time-based animations settle: scroll-linked fills never "finish", and a
  // countdown digit that ticks cancels its own drop-in (app/motion.css).
  await dialog.evaluate((el) =>
    Promise.all(
      el
        .getAnimations({ subtree: true })
        .filter((a) => a.timeline === document.timeline && a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  return dialog;
}

test.describe("Neutralize dialog: a small cross SOL long", () => {
  test.describe.configure({ timeout: 90_000 });

  test("reads as a decision: risk, recommended method, before and after, timeline, one action", async ({ page, baseURL }) => {
    const d = await openDrawer(page, baseURL!);
    // Only the dialog's own errors: the terminal behind it streams live data of its own.
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    // The position and the risk it faces.
    await expect(d.getByRole("heading", { name: /SOL\s+long\s+6\.\dx/i })).toBeVisible();
    await expect(d.getByText("Fed decision")).toBeVisible();
    await expect(d.getByText("Liq odds through the window, now")).toBeVisible();
    await expect(d.getByRole("img", { name: /3σ Fed move is \d+\.\d%\. Liquidation is \d+\.\d% away now/ })).toBeVisible();

    // Cross margin: Shield cannot run, so Timeout is recommended: a cut now, a one-tap restore later.
    const timeout = d.getByRole("tab", { name: /Timeout/ });
    await expect(timeout).toHaveAttribute("aria-selected", "true");
    await expect(timeout).toContainText("Recommended");
    await expect(timeout).toContainText("Available");
    await expect(d.getByText(/Timeout cuts your leverage now\. When the window closes, we'll send you a one-tap restore\./)).toBeVisible();
    await expect(d.getByText(/not on mainnet yet/)).toBeVisible();
    await expect(d.getByRole("tab", { name: /Shield/ })).toContainText("Isolated only");

    // Before → after, from the engine.
    const table = d.getByRole("table", { name: "Before and after Timeout" });
    for (const row of ["Liq odds through the window", "Liquidation price", "Worst case (3σ move)", "Size through the print", "Cost, all in"]) {
      await expect(table.getByRole("rowheader", { name: row })).toBeAttached();
    }
    await expect(table.getByRole("row", { name: /Liquidation price/ })).toContainText(/57\.\d{3}/);

    // Timeline and the action bar's exact sentence.
    const tl = d.getByRole("list", { name: "Timeline" });
    await expect(tl.getByRole("listitem")).toHaveText([/^Cut\s*\d{1,2}:\d{2} [AP]M ET$/, /^Print\s*\d{1,2}:\d{2} [AP]M ET$/, /^Restore\s*\d{1,2}:\d{2} [AP]M ET$/]);
    const bar = d.getByTestId("nz-action-bar");
    await expect(bar).toContainText(/Cut SOL to 3x at \d{1,2}:\d{2} [AP]M ET; restore at \d{1,2}:\d{2} [AP]M ET\. About \$\d+\.\d{2} all in\./);
    await expect(bar.getByRole("button", { name: /Connect wallet to act/ })).toBeVisible();

    // Advanced is tucked away until asked for.
    await expect(d.getByRole("group", { name: "Slippage cap" })).toBeHidden();
    await d.getByText("Advanced", { exact: true }).click();
    await expect(d.getByRole("group", { name: "Slippage cap" })).toBeVisible();

    // A preset reprices in place.
    await d.getByRole("button", { name: "2x", exact: true }).click();
    await expect(bar).toContainText("Cut SOL to 2x");
    // Flat is a 0x target: close it all before the print, reopen after (the Hedge section's "Go flat").
    await d.getByRole("button", { name: "Flat", exact: true }).click();
    await expect(bar).toContainText("Cut SOL to 0x");
    await expect(table.getByRole("row", { name: /Size through the print/ })).toContainText("0%");

    expect(errors).toEqual([]);
  });

  test("nothing clips: no sideways overflow, whole tab labels, every event chip in view, the bar on screen", async ({ page, baseURL }) => {
    const d = await openDrawer(page, baseURL!);
    const scroller = d.locator("[data-scroll]");
    const overflow = await scroller.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    for (const tab of await d.getByRole("tab").all()) {
      const clipped = await tab.evaluate((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
      expect(clipped).toBe(false);
    }
    const nav = d.getByRole("navigation", { name: "Release to price" });
    const box = (await nav.boundingBox())!;
    for (const chip of await nav.getByRole("button").all()) {
      const b = (await chip.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(box.x - 0.5);
      expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
    }
    // Every figure in the before → after table fits its cell.
    for (const cell of await d.getByRole("cell").all()) {
      const fits = await cell.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
      expect(fits).toBe(true);
    }
    const bar = (await d.getByTestId("nz-action-bar").boundingBox())!;
    const vp = page.viewportSize()!;
    expect(bar.y + bar.height).toBeLessThanOrEqual(vp.height + 1);
  });

  test("Fix my odds opens Timeout at the largest leverage under 5% through the hold", async ({ page, baseURL }) => {
    // The row offers it only above 5% through the hold, so pin every input of that figure. On the BTC
    // terminal the SOL row prices at the fixture's own mark and SOL's config vol (only the page's own
    // market takes the live mark and vol), and with the browser's clock ten days back the hold to the
    // next release is at least nine days long: well over 5% for this 6.xx long, whatever SOL or the
    // calendar did today. (At live inputs it drifted to exactly 5.0% and the button never showed.)
    await page.clock.setFixedTime(Date.now() - 10 * 86_400_000);
    const d = await openDrawer(page, baseURL!, "Fix my odds", "/trade/BTC");
    await expect(d.getByRole("tab", { name: /Timeout/ })).toHaveAttribute("aria-selected", "true");
    const slider = d.getByRole("slider");
    const target = Number((await slider.getAttribute("aria-valuetext"))!.replace("x", ""));
    expect(target).toBeGreaterThanOrEqual(1);
    // Below the position's own 6.xx: a whole leverage, so 6 on a quiet day (the hold allows just
    // under 6.xx), lower when SOL's live vol is up.
    expect(target).toBeLessThanOrEqual(6);
    expect(Number.isInteger(target)).toBe(true);
  });

  test("Shield says why it cannot run; Hedge reports the quote service's answer", async ({ page, baseURL }) => {
    const d = await openDrawer(page, baseURL!);
    await d.getByRole("tab", { name: /Shield/ }).click();
    const bar = d.getByTestId("nz-action-bar");
    await expect(bar).toContainText("Shield tops up isolated positions");
    await expect(bar.getByRole("button", { name: /Shield/ })).toBeDisabled();

    await d.getByRole("tab", { name: /Hedge/ }).click();
    await expect(d.getByRole("tabpanel").getByText(WORLD_PENDING)).toBeVisible();
    await expect(bar).toContainText(WORLD_PENDING);
  });
});
