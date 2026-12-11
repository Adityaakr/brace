import { expect, test, type Page } from "@playwright/test";

// Light and dark themes (app/_lib/theme.ts): the system preference by default, a header toggle that
// remembers a different choice, and no flash of the wrong theme on load.

const toggle = (page: Page) => page.getByRole("button", { name: /light and dark theme/i });
const bg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const LIGHT_BG = "rgb(245, 245, 249)";
const DARK_BG = "rgb(13, 12, 16)";

test.describe("on a light system", () => {
  test.use({ colorScheme: "light" });

  test("pages open in the light theme, with no dark frame first", async ({ page }) => {
    // Record the theme at the first moment <body> exists, before any paint.
    await page.addInitScript(() => {
      new MutationObserver((_, mo) => {
        if (!document.body) return;
        (window as unknown as { __firstTheme?: string }).__firstTheme = document.documentElement.dataset.theme;
        mo.disconnect();
      }).observe(document, { childList: true, subtree: true });
    });
    for (const path of ["/", "/app", "/trade/SOL", "/events"]) {
      await page.goto(path);
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      expect(await page.evaluate(() => (window as unknown as { __firstTheme?: string }).__firstTheme), path).toBe("light");
      expect(await bg(page), path).toBe(LIGHT_BG);
    }
  });

  test("the toggle switches to dark, remembers it, and switching back follows the system again", async ({ page }) => {
    await page.goto("/app");
    await toggle(page).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await bg(page)).toBe(DARK_BG);
    expect(await page.evaluate(() => localStorage.getItem("brace-theme"))).toBe("dark");

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    await toggle(page).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    // Light is this system's own theme: nothing stored, so a later system change is followed.
    expect(await page.evaluate(() => localStorage.getItem("brace-theme"))).toBeNull();
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("the chart colour tokens switch with the theme", async ({ page, isMobile }) => {
    await page.goto("/trade/SOL");
    // The chart's grid and axis text come from the theme's tokens.
    const axisText = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--chart-text").trim());
    expect(await axisText()).toBe("#6b6878");
    if (!isMobile) await expect(page.locator("canvas").first()).toBeVisible();
    await toggle(page).click();
    expect(await axisText()).toBe("#8b8b90");
  });
});

test.describe("on a dark system", () => {
  test.use({ colorScheme: "dark" });

  test("pages open in the dark theme and a stored light choice wins", async ({ page }) => {
    await page.goto("/app");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await bg(page)).toBe(DARK_BG);
    await page.evaluate(() => localStorage.setItem("brace-theme", "light"));
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    expect(await bg(page)).toBe(LIGHT_BG);
  });

  test("the focus ring is Solana teal in both themes", async ({ page, isMobile }) => {
    test.skip(isMobile, "keyboard focus");
    await page.goto("/app");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    const ring = () => page.evaluate(() => getComputedStyle(document.activeElement!).boxShadow);
    expect(await ring()).toContain("rgb(63, 224, 208)");
    await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
    expect(await ring()).toContain("rgb(10, 143, 156)");
  });
});
