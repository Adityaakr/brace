import { expect, test, type Locator } from "@playwright/test";

// The motion layer (app/motion.css, app/_components/motion, app/template.tsx):
// the numbers it animates must still read as the true figure, rolled digits must
// land on their value, and nothing may stay hidden for anyone who asks for less motion.

/** Each odometer digit's strip ends on the digit it holds. */
async function digitsSettled(tk: Locator) {
  return tk.evaluate((el) =>
    [...el.querySelectorAll<HTMLElement>(".tk-d")].every((d) => {
      const want = Number(d.textContent);
      const cs = getComputedStyle(d, "::before");
      const ty = new DOMMatrix(cs.transform === "none" ? undefined : cs.transform).m42;
      const line = parseFloat(cs.height) / 10;
      return Math.abs(ty + want * line) < 1;
    }),
  );
}

test("a ticker reads as its figure and its digits roll onto it", async ({ page }) => {
  await page.goto("/markets");
  const oi = page.locator("dl dd").filter({ has: page.locator(".tk") }).first();
  await expect(oi).toBeVisible();
  // textContent is the formatted figure itself: the 0-9 strips are CSS, not text.
  await expect(oi).toHaveText(/^\$[\d.,]+[KMBT]?$/);
  const tk = oi.locator(".tk");
  expect(await tk.locator(".tk-d").count()).toBeGreaterThan(0);
  // The strip sits under the events band: it rolls once it scrolls in.
  await oi.scrollIntoViewIfNeeded();
  await expect.poll(() => digitsSettled(tk), { timeout: 5000 }).toBe(true);
});

test("a ticker below the fold waits at zero and rolls in when scrolled to", async ({ page }) => {
  await page.goto("/");
  const below = page.locator('.tk[data-on="view"]').first();
  test.skip((await below.count()) === 0, "no live figure below the fold on this load (venue scan and proof cards hide without data)");
  await expect(below).toHaveAttribute("data-armed", "");
  await below.scrollIntoViewIfNeeded();
  await expect(below).not.toHaveAttribute("data-armed", "", { timeout: 5000 });
  await expect.poll(() => digitsSettled(below), { timeout: 5000 }).toBe(true);
});

test("countdown digits tick as text, one span per digit", async ({ page }) => {
  await page.goto("/events");
  const cd = page.locator("main time").filter({ has: page.locator(".cd-d") }).first();
  await expect(cd).toBeVisible({ timeout: 20_000 });
  const first = await cd.textContent();
  expect(first).toMatch(/\d/);
  expect(first).not.toContain("--");
  await expect.poll(() => cd.textContent(), { timeout: 4000 }).not.toBe(first);
});

test("a route change lands on the new page, fully visible", async ({ page }) => {
  await page.goto("/markets");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Every Phoenix perp/);
  const nav = page.getByRole("navigation", { name: "Sections" }).first();
  await nav.getByRole("link", { name: "Events", exact: true }).click();
  await expect(page).toHaveURL(/\/events/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/fixture list/);
  // The page ends opaque, with no route animation left running.
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector("main")!).opacity), { timeout: 3000 }).toBe("1");
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => String((a as CSSAnimation).animationName).startsWith("m-page")).length), { timeout: 3000 }).toBe(0);
});

/** The hero's second line as shown: the struck word, then each slot's current word (not one rolling away). */
const heroLine = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const line = document.querySelector("h1 [data-slot]")?.parentElement;
    if (!line) return "";
    const struck = line.querySelector(".strike")?.textContent ?? "";
    const words = [...line.querySelectorAll("[data-slot]")].map((s) => s.querySelector("[data-cur]")?.textContent ?? "");
    return [struck, ...words].join(" ");
  });

// The hero's timers run on Playwright's clock, so these tests skip the real waits (about 4.3 s to the first flip).
test("the hero strikes Survive, lands the line, then flips it while the heading reads one sentence", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  const h1 = page.getByRole("heading", { level: 1 });
  const line = page.locator("h1 [data-flips]");
  await expect(line).toHaveAttribute("data-flips", "run");
  expect(await heroLine(page)).toBe("Survive Hedge all the news.");
  // The first flip comes after the opening (1.7 s) and one hold (2.6 s).
  await page.clock.runFor(4400);
  await expect.poll(() => heroLine(page)).toBe("Survive Protect your positions.");
  await expect(h1).toHaveAccessibleName("Brace Markets: Stay leveraged. Hedge all the news.");
  // Nothing below the headline moves while it flips: the slots keep their first words' room.
  const sub = page.locator("h1 + p");
  const y = await sub.evaluate((e) => e.getBoundingClientRect().top);
  await page.clock.runFor(2600);
  await expect.poll(() => heroLine(page)).toBe("Survive Hedge every event.");
  expect(await sub.evaluate((e) => e.getBoundingClientRect().top)).toBe(y);
});

test("the hero stops flipping off screen and resumes when it is back", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  const line = page.locator("h1 [data-flips]");
  await expect(line).toHaveAttribute("data-flips", "run");
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(line).toHaveAttribute("data-flips", "paused");
  await page.clock.runFor(12_000);
  expect(await heroLine(page)).toBe("Survive Hedge all the news.");
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(line).toHaveAttribute("data-flips", "run");
  await page.clock.runFor(2700);
  await expect.poll(() => heroLine(page)).toBe("Survive Protect your positions.");
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("every staggered card and ticker is shown at once", async ({ page }) => {
    await page.goto("/");
    const kids = page.locator(".stagger > *");
    const n = await kids.count();
    expect(n).toBeGreaterThan(3);
    const opacities = await kids.evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity));
    expect(opacities.every((o) => o === "1")).toBe(true);
    // Below-fold tickers are never set back to zero.
    expect(await page.locator(".tk[data-armed]").count()).toBe(0);
  });

  test("the hero shows the struck word and the first line, and never flips", async ({ page }) => {
    await page.clock.install();
    await page.goto("/");
    await expect(page.locator("h1 [data-flips]")).toHaveAttribute("data-flips", "off");
    await page.clock.runFor(12_000);
    expect(await heroLine(page)).toBe("Survive Hedge all the news.");
    expect(await page.locator("h1 .flip-out").count()).toBe(0);
  });
});
