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

const HERO_PHRASES = ["Hedge all the news.", "Protect your positions.", "Hedge every event.", "Neutralize the Fed.", "Hedge CPI.", "Hedge all the news."];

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

/** Mid-flip, frozen: words that overlap (inside a slot, or one slot's word over another piece), scaled words, and pieces off screen. */
const heroFrame = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const line = document.querySelector("h1 [data-flips]")!;
    const vw = document.documentElement.clientWidth;
    const bad: string[] = [];
    const boxes: { t: string; owner: Element; l: number; r: number; top: number; bot: number }[] = [];
    for (const el of line.querySelectorAll("[data-move]")) {
      const box = el.getBoundingClientRect();
      if (!el.matches("[data-slot]")) {
        boxes.push({ t: el.textContent ?? "", owner: el, l: box.left, r: box.right, top: box.top, bot: box.bottom });
        continue;
      }
      for (const w of el.querySelectorAll<HTMLElement>(":scope > *")) {
        const m = new DOMMatrix(getComputedStyle(w).transform === "none" ? undefined : getComputedStyle(w).transform);
        if (Math.abs(m.a - 1) > 1e-3 || Math.abs(m.d - 1) > 1e-3 || Math.abs(m.b) > 1e-3 || Math.abs(m.c) > 1e-3) bad.push(`scaled ${w.textContent}`);
        if (w.matches(".flip-size") || Number(getComputedStyle(w).opacity) <= 0.1) continue;
        // What shows of a word is what the slot's window lets through.
        const r = w.getBoundingClientRect();
        const top = Math.max(r.top, box.top);
        const bot = Math.min(r.bottom, box.bottom);
        if (bot - top > 0.5) boxes.push({ t: w.textContent ?? "", owner: el, l: r.left, r: r.right, top, bot });
      }
    }
    for (const b of boxes) if (b.l < 0 || b.r > vw) bad.push(`off screen ${b.t} ${Math.round(b.l)}..${Math.round(b.r)} of ${vw}`);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const oy = Math.min(a.bot, b.bot) - Math.max(a.top, b.top);
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        if (oy > 2 && ox > 2) bad.push(`overlap ${a.t} / ${b.t}`);
      }
    return bad;
  });

// The captain's screenshot (Dec 8): "Hedge" drawn over "Protect", "your positions." squashed under
// "all the news.", and the struck "Survive" off the left edge. Each flip is frozen at a quarter, half
// and three quarters, at a phone, a tablet and a desktop width.
for (const width of [360, 768, 1440]) {
  test(`at ${width} px the hero's flips never overlap, squash or leave the screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.clock.install();
    await page.goto("/");
    await expect(page.locator("h1 [data-flips]")).toHaveAttribute("data-flips", "run");
    await page.evaluate(() => document.fonts.ready);
    let wait = 4400;
    for (let k = 1; k < HERO_PHRASES.length; k++) {
      await page.clock.runFor(wait);
      wait = 2600;
      await expect.poll(() => heroLine(page)).toBe(`Survive ${HERO_PHRASES[k]}`);
      for (const at of [0.25, 0.5, 0.75]) {
        await page.evaluate((f) => {
          for (const a of document.querySelector("h1")!.getAnimations({ subtree: true })) {
            a.pause();
            const t = a.effect!.getComputedTiming();
            a.currentTime = Number(t.delay ?? 0) + Number(t.duration) * f;
          }
        }, at);
        expect(await heroFrame(page), `flip to "${HERO_PHRASES[k]}" at ${at * 100}%`).toEqual([]);
      }
      await page.evaluate(() => document.querySelector("h1")!.getAnimations({ subtree: true }).forEach((a) => a.finish()));
      expect(await heroFrame(page), `"${HERO_PHRASES[k]}" at rest`).toEqual([]);
    }
  });
}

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
