import { expect, test } from "@playwright/test";

// Tailwind's preflight zeroes every margin, which once pinned modal dialogs (deposit, withdraw,
// transaction) to the top-left corner. A modal <dialog> must open centred on every app page.
for (const path of ["/trade/SOL", "/portfolio", "/app"]) {
  test(`a modal dialog opens centred on ${path}`, async ({ page }) => {
    await page.goto(path);
    const gap = await page.evaluate(() => {
      const d = document.createElement("dialog");
      d.innerHTML = '<p style="width:280px;height:180px">probe</p>';
      document.body.appendChild(d);
      d.showModal();
      const r = d.getBoundingClientRect();
      return { left: r.left, right: innerWidth - r.right, top: r.top, bottom: innerHeight - r.bottom };
    });
    expect(gap.left).toBeGreaterThan(8);
    expect(Math.abs(gap.left - gap.right)).toBeLessThan(2);
    expect(Math.abs(gap.top - gap.bottom)).toBeLessThan(2);
  });
}

// One focus state per text field: the field box lights up, the input inside draws no ring.
test("text fields focus their box, never a ring inside it", async ({ page, isMobile }) => {
  await page.goto("/trade/SOL");
  if (isMobile) await page.getByRole("button", { name: "Trade", exact: true }).click();
  const size = page.getByRole("textbox", { name: /Order size/ });
  await size.click();
  // The box's border eases in (150 ms), so poll for its settled colour.
  await expect
    .poll(() =>
      size.evaluate((el) => ({
        ring: getComputedStyle(el).boxShadow,
        outline: getComputedStyle(el).outlineStyle,
        box: getComputedStyle(el.closest("label")!).borderColor,
      })),
    )
    .toEqual({ ring: "none", outline: "none", box: "rgba(139, 108, 255, 0.5)" });

  // Buttons keep their keyboard ring.
  await page.keyboard.press("Tab");
  const ring = await page.evaluate(() => getComputedStyle(document.activeElement!).boxShadow);
  expect(ring).not.toBe("none");

  await page.goto("/markets");
  const filter = page.getByRole("searchbox", { name: "Filter markets" });
  await filter.click();
  expect(await filter.evaluate((el) => getComputedStyle(el).boxShadow)).toBe("none");

  // The search palette: no ring on its input, its row's rule lights instead.
  await page.getByTestId("search").first().click();
  const query = page.getByRole("dialog", { name: "Search" }).getByRole("combobox");
  await expect(query).toBeFocused();
  expect(await query.evaluate((el) => getComputedStyle(el).boxShadow)).toBe("none");
  expect(await query.evaluate((el) => getComputedStyle(el.parentElement!).borderBottomColor)).toBe("rgba(139, 108, 255, 0.5)");
});
