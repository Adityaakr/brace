import { expect, test } from "@playwright/test";

test("the landing explains Brace on live data and leads into the app", async ({ page, isMobile }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName(/Stay leveraged\. Hedge all the news\./i);
  // The exchange chrome is hidden; the landing has its own header with one way in.
  // The pages show from tablet width up; phones get the one button.
  if (!isMobile) await expect(page.getByRole("navigation", { name: "Brace Markets sections" })).toBeVisible();
  // The whole story on one page, in order; How it works, Proof and About reuse its sections.
  const order = ["problem", "markets", "events", "priced", "how", "tour", "odds", "solana", "security", "sources", "who", "proof", "roadmap", "faq"];
  for (const id of order) await expect(page.locator(`section#${id}`), id).toHaveCount(1);
  // Streamed sections land in a hidden holder first and React moves them into place: read the order once they have moved.
  await expect
    .poll(() => page.locator("section[id]").evaluateAll((els, want) => els.filter((e) => !e.closest("[hidden]")).map((e) => e.id).filter((id) => want.includes(id)), order))
    .toEqual(order);
  // The header's anchors land on sections of this page.
  for (const a of await page.getByRole("navigation", { name: "Brace Markets sections" }).getByRole("link").all()) {
    const href = (await a.getAttribute("href")) ?? "";
    expect(href).toMatch(/^\/#[a-z]+$/);
    await expect(page.locator(href.slice(1)), href).toHaveCount(1);
  }
  // The hero's logo row sits clear above the live dashboard: no overlap.
  const logos = await page.locator("ul[aria-labelledby='built-on']").evaluate((el) => el.parentElement!.parentElement!.getBoundingClientRect().bottom);
  const dash = await page.locator("[class*='dashWrap']").evaluate((el) => el.getBoundingClientRect().top);
  expect(dash - logos).toBeGreaterThanOrEqual(48);
  // Why Solana: five claims, each linked to its proof.
  await expect(page.locator("#solana article")).toHaveCount(5);
  for (const a of await page.locator("#solana article a").all()) await expect(a).toHaveAttribute("href", /^(\/|https:\/\/solscan\.io\/)/);
  // "Trade on" (the venues, Phoenix and World first): each service's official mark, named and linked, every mark loaded.
  // The read-only odds data sources are not in the hero; the Sources section names them.
  const builtOn = page.getByRole("list", { name: "Trade on" });
  await expect(page.getByRole("list", { name: "Odds data from" })).toHaveCount(0);
  for (const [name, href] of [["Phoenix", "https://phoenix.trade"], ["World", "https://world.xyz"], ["Solana", "https://solana.com"], ["Privy", "https://www.privy.io"]]) {
    await expect(builtOn.getByRole("link", { name, exact: true }), name).toHaveAttribute("href", href);
  }
  await expect(builtOn.getByRole("link").first()).toHaveAccessibleName("Phoenix");
  // Data sources are never listed as somewhere Brace trades.
  await expect(builtOn.getByRole("link", { name: /Jupiter|Polymarket|Hyperliquid|Kalshi/ })).toHaveCount(0);
  // Kalshi is dropped from public pages (its terms bar display without written consent).
  await expect(page.getByText(/Kalshi/)).toHaveCount(0);
  for (const img of await page.locator("ul[aria-labelledby] img").all()) {
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  }
  // The leverage explainer is live and interactive.
  const slider = page.getByRole("slider", { name: "Leverage" });
  await slider.scrollIntoViewIfNeeded();
  const before = await page.locator("#odds dd").nth(0).textContent();
  await slider.focus();
  await page.keyboard.press("End");
  await expect(page.locator("#odds dd").nth(0)).not.toHaveText(before ?? "");
  await expect(page.getByText(/demo book|sample positions/i)).toHaveCount(0);
  // The copy's corrections hold: no "safe" leverage, no superlative; Timeout is live and what is not built says Next.
  await expect(page.getByText(/safe \d+x|fastest perps venue|multiplies the two/i)).toHaveCount(0);
  await expect(page.locator("#how").getByText("Live: Timeout", { exact: true })).toBeAttached();
  await expect(page.locator("#how").getByText(/^Also live: Hedge and Floor bought on World/)).toBeAttached();
  // World, the venue: with a key its live rounds sit on the landing, with the Chainlink settlement stated; without one the section is absent.
  const world = (await (await page.request.get("/api/world/status")).json()) as { configured: boolean };
  if (world.configured) await expect(page.locator("#world")).toContainText(/Chainlink/);
  else await expect(page.locator("#world")).toHaveCount(0);

  // More in the app: Fix my odds and alerts, each with its way in.
  const more = page.locator("#tour article");
  await expect(more.filter({ hasText: "Fix my odds" }).getByRole("link")).toHaveAttribute("href", "/trade/SOL");
  await expect(more.filter({ hasText: "Alerts before the release" }).getByRole("link")).toHaveAttribute("href", "/alerts");

  // How it works (its own page too): the next events priced, every market, the week and the app.
  await page.goto("/how-it-works");
  for (const id of ["problem", "priced", "markets", "events", "tour"]) await expect(page.locator(`section#${id}`), id).toBeAttached();
  // The next events, priced: each card links to its event page.
  const priced = page.locator("#priced article");
  expect(await priced.count()).toBeGreaterThan(0);
  await expect(priced.first().getByRole("link", { name: /Open the event/ })).toHaveAttribute("href", /^\/e\//);
  // Inside the app: the screens load (lazy, through next/image).
  const shots = page.locator("#tour img");
  await expect(shots).toHaveCount(3);
  await shots.last().scrollIntoViewIfNeeded();
  await expect.poll(() => shots.last().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  // Proof: the venue scan shows only when one exists, and always says how old it is.
  await page.goto("/proof");
  for (const id of ["proof", "sources", "roadmap"]) await expect(page.locator(`section#${id}`), id).toBeAttached();
  if (await page.locator("section#venue").count()) await expect(page.locator("#venue").getByText(/^Scanned /)).toBeVisible();
  // About: who it is for, self-custody, the FAQ and the hackathon brief.
  await page.goto("/about");
  for (const id of ["security", "faq", "brief"]) await expect(page.locator(`section#${id}`), id).toBeAttached();
  await expect(page.locator("#brief")).toContainText("Judged by Phoenix, World and Solflare");
  await page.getByRole("link", { name: /Open the app/ }).first().click();
  await expect(page).toHaveURL(/\/app$/);
  // Client navigation, no reload: the app header and its sections show at once.
  await expect(page.getByRole("navigation", { name: "Sections" }).first()).toBeVisible();
});

test("one headline everywhere: hero, footer, title, description and social card", async ({ page, request }) => {
  const line = "Stay leveraged. Hedge all the news.";
  await page.goto("/");
  // The hero strikes "Survive" before "Hedge"; the struck word is visual only, so readers hear the line.
  await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName(`Brace Markets: ${line}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Brace Markets: Stay leveraged. Survive Hedge all the news.`);
  await expect(page.locator("footer").getByText(line, { exact: true })).toBeVisible();
  await expect(page).toHaveTitle(`Brace Markets: ${line}`);
  for (const sel of ['meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]']) {
    await expect(page.locator(sel), sel).toHaveAttribute("content", new RegExp(`^${line.replace(/\./g, "\\.")} `));
  }
  await expect(page.locator('meta[property="og:image:alt"]')).toHaveAttribute("content", `Brace Markets: ${line}`);
  expect((await request.get("/opengraph-image")).status()).toBe(200);
  // Usage: seven days of counts, totals and one row per day.
  const stats = await request.get("/stats");
  expect(stats.status()).toBe(200);
  const week = await stats.json();
  expect(week).toMatchObject({ v: 1, days: 7 });
  for (const k of ["wallets", "walletViews", "quotes", "phoenixOrders", "worldHedges"]) expect(typeof week[k], k).toBe("number");
  expect(week.byDay).toHaveLength(7);
  // The brand: favicons, the manifest and the lockup in the header.
  for (const href of ["/icon.svg", "/favicon.ico", "/apple-icon.png", "/brand/icon-192.png", "/brand/logo-dark.png"]) {
    expect((await request.get(href)).status(), href).toBe(200);
  }
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({ name: "Brace Markets", short_name: "Brace", start_url: "/app" });
  await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveCount(1);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
  await expect(page.getByRole("link", { name: "Brace Markets home" }).first()).toContainText("Brace Markets");
  // The old taglines and the hero's trust row are gone.
  await expect(page.getByText(/Every trade has a next event|Phoenix perps on Solana, with every event/)).toHaveCount(0);
  await expect(page.getByText("Your keys, your wallet", { exact: true })).toHaveCount(0);
});

test("the landing's proof leads with the backtest, quotes its references with sources, and the changelog dates what is live", async ({ page }) => {
  await page.goto("/");
  const proof = page.locator("section#proof");
  await expect(proof).not.toContainText(/Built during the hackathon/i);
  // The backtest opens the proof, linked to the calibration page.
  await expect(proof.getByRole("link", { name: /replayed minute by minute/ })).toHaveAttribute("href", "/calibration");
  // Five references; the hackathon brief and its judges line moved to About.
  const refs = proof.getByRole("list", { name: "Who's asking for this" }).getByRole("link");
  await expect(refs).toHaveCount(5);
  for (const a of await refs.all()) {
    await expect(a).toHaveAttribute("href", /^https:\/\//);
    await expect(a).toHaveAttribute("target", "_blank");
  }
  await expect(refs.first()).toContainText("Kyle Samani");
  // Real images on every card (photos and official marks, self-hosted), each loaded.
  const imgs = proof.locator("ul[aria-labelledby] img");
  await expect(imgs).toHaveCount(5);
  for (const img of await imgs.all()) {
    await expect(img).toHaveAttribute("src", /^\/(people|brands)\//);
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  }
  // No notes list at the foot: sources sit beside their figures.
  await expect(page.locator("#notes")).toHaveCount(0);
  await expect(page.locator('a[href^="#note-"]')).toHaveCount(0);
  // What's live and what's next is a dated changelog: shipped lines by day, each
  // linking the commit that shipped it, and planned lines with a target date.
  const road = page.locator("section#roadmap");
  await expect(road.locator('[data-state="live"]').first()).toContainText("Live");
  await expect(road.locator("time").first()).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}$/);
  const commits = road.getByRole("link", { name: /^Commit [0-9a-f]{7} on GitHub$/ });
  expect(await commits.count()).toBeGreaterThan(5);
  await expect(commits.first()).toHaveAttribute("href", /^https:\/\/github\.com\/Adityaakr\/brace\/commit\/[0-9a-f]{7}$/);
  await expect(road.getByText(/^Target [A-Z][a-z]{2} \d{1,2}$/).first()).toBeVisible();
});

test("the landing's events show the live week and its sources show their marks", async ({ page, request }) => {
  await page.goto("/how-it-works");
  // Section icons come from one sprite file.
  expect((await request.get("/landing/icons.svg")).headers()["content-type"]).toContain("image/svg+xml");
  const events = page.locator("#events");
  // Seven New York days from today, then the next events, each linked to its page.
  await expect(events.getByRole("list", { name: "The next seven days in New York" }).getByRole("listitem")).toHaveCount(7);
  const week = events.getByRole("list", { name: "This week's events" }).getByRole("listitem");
  expect(await week.count()).toBeGreaterThan(0);
  await expect(week.first().getByRole("link").first()).toHaveAttribute("href", /^\/(e|events)/);
  // The seven kinds of event, then the way into the full calendar.
  await expect(events.getByRole("list", { name: "Event types, examples and what they move" }).getByRole("heading", { level: 3 })).toHaveCount(7);
  await expect(events.getByRole("link", { name: /Open the full calendar/ })).toHaveAttribute("href", "/events");
  // Data sources (on the Proof page): every publisher's official mark, linked to its own site, and every mark loads.
  await page.goto("/proof");
  const sources = page.locator("#sources");
  await sources.scrollIntoViewIfNeeded();
  for (const [name, href] of [
    ["BLS", "https://www.bls.gov"],
    ["Federal Reserve", "https://www.federalreserve.gov"],
    ["Bank of Japan", "https://www.boj.or.jp/en/"],
    ["NYSE", "https://www.nyse.com"],
  ]) {
    await expect(sources.getByRole("link", { name, exact: true }), name).toHaveAttribute("href", href);
  }
  await expect(sources.getByRole("link", { name: /Phoenix perps/ })).toHaveAttribute("href", "https://phoenix.trade");
  const marks = sources.locator("img");
  expect(await marks.count()).toBeGreaterThanOrEqual(18);
  for (const img of await marks.all()) {
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  }
});

// Next keeps the landing mounted (hidden) after a client navigation; its "hide the app chrome"
// rule must not follow the visitor into the app.
test("every way from the landing into the app shows the app header without a reload", async ({ page }) => {
  for (const [from, link] of [
    ["/", /^Start trading/],
    ["/", /^Explore the markets/],
    ["/how-it-works", /^Open the event$/],
  ] as const) {
    await page.goto(from);
    await page.getByRole("link", { name: link }).first().click();
    await expect.poll(() => new URL(page.url()).pathname).not.toBe(from);
    await expect(page.getByRole("navigation", { name: "Sections" }).first(), String(link)).toBeVisible();
  }
});

test("the app home leads with the next high-impact events and a way in", async ({ page }) => {
  await page.goto("/app");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Brace/i);
  await expect(page.getByRole("region", { name: "Next high-impact events" })).toBeVisible();
  // Signed out: no demo book anywhere, a sign-in (or connect) call to action instead.
  await expect(page.getByText(/demo book|sample positions/i)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /every position against every event/i })).toBeVisible();
});

test("the hero prices the markets an event moves at the leverage the trader picks", async ({ page }) => {
  await page.goto("/app");
  const panel = page.getByRole("region", { name: "How it moves your markets" }).first();
  await expect(panel).toBeVisible();
  const lev = panel.getByRole("group", { name: "Liq odds at" });
  await expect(lev.getByRole("radio", { name: "20x" })).toBeChecked();
  // Each market card shows exactly one leverage's odds, and the toggle swaps every card at once.
  const cards = panel.getByRole("listitem");
  const n = await cards.count();
  test.skip(n === 0, "no Phoenix market priced off the next event");
  const shown = (l: number) => panel.locator(`[data-lev="${l}"]:visible`);
  await expect(shown(20)).toHaveCount(n);
  await expect(shown(5)).toHaveCount(0);
  await lev.getByRole("radio", { name: "5x" }).check();
  await expect(shown(5)).toHaveCount(n);
  await expect(shown(20)).toHaveCount(0);
  // The summary sits apart from the cards and links to the event.
  const sum = panel.getByRole("complementary", { name: "Every market it moves" });
  await expect(sum.getByRole("link", { name: /Event details/ })).toHaveAttribute("href", /^\/e\//);
});

test("the site serves the agent files and every doc at its repo path", async ({ request }) => {
  for (const path of ["/llms.txt", "/llms-full.txt", "/openapi.json", "/.well-known/brace.json"]) {
    expect((await request.get(path)).status(), path).toBe(200);
  }
  const readme = await request.get("/README.md");
  expect(readme.status()).toBe(200);
  expect(await readme.text()).toContain("## For agents");
  const model = await request.get("/docs/MODEL.md");
  expect(model.status()).toBe(200);
  expect(model.headers()["content-type"]).toContain("markdown");
  expect((await request.get("/AGENTS.md")).status()).toBe(200);
  expect((await request.get("/docs/diagrams/architecture.svg")).headers()["content-type"]).toContain("image/svg+xml");
  expect((await request.get("/docs/no-such-doc.md")).status()).toBe(404);
});
