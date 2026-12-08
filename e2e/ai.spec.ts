import { expect, test } from "@playwright/test";

// Brace AI's panel against a scripted stream (no model call). The assistant
// is off unless BRACE_AI_ENABLED is set (at build and at run time), so this
// skips where it is off (CI by default).
const STREAM = [
  { t: "meta", id: "e2e", model: "claude-sonnet-5-5" },
  { t: "step", id: "s1", tool: "get_event", label: "Opening the event", past: "Opened the event", detail: "fed-2026-12-09" },
  { t: "step", id: "s2", tool: "liq_odds", label: "Running the liq-odds model", past: "Ran the liq-odds model", detail: "SOL 20x long" },
  { t: "step_done", id: "s2", ms: 12, ok: true, detail: "SOL 20x long", summary: "9.9% through Fed decision" },
  { t: "step_done", id: "s1", ms: 840, ok: true, detail: "Fed decision", summary: "25 bps increase 97% · moves 115 markets" },
  { t: "text", d: "The [Fed decision](/e/fed-2026-12-09) is Wednesday. Polymarket prices **25 bps increase 97%**.\n\n" },
  { t: "text", d: "- SOL at 20x: 9.9% (Brace's model)\n- [not a Brace link](https://evil.example/x)" },
  {
    t: "cards",
    cards: [
      {
        kind: "odds",
        symbol: "SOL",
        href: "/markets/SOL",
        side: "long",
        asked: 20,
        leverage: 20,
        distance: 0.0306,
        withEvent: 0.099,
        quiet: 0.0007,
        event: { id: "fed-2026-12-09", title: "Fed decision", href: "/e/fed-2026-12-09", at: "2026-12-09T19:00:00.000Z" },
      },
      { kind: "event", id: "fed-2026-12-09", href: "/e/fed-2026-12-09", title: "Fed decision", at: "2026-12-09T19:00:00.000Z", timeKnown: true, impact: "high", category: "rates" },
    ],
  },
  {
    t: "sources",
    sources: ["Federal Reserve", "polymarket", "phoenix", "Phoenix market (ANT)"],
    refs: [{ name: "Federal Reserve", url: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm" }, { name: "polymarket", url: "https://polymarket.com/event/fed" }, { name: "phoenix", url: "https://phoenix.trade" }, { name: "Phoenix market (ANT)" }],
  },
  { t: "next", questions: ["What about a 20x SOL short?", "Fed decision: what else lands that day?"] },
  { t: "done", stop: "end" },
];

test("Brace AI opens from the events page and answers as an agent: steps, a grounded answer with safe links, cards, sources, follow-ups", async ({ page, isMobile }) => {
  await page.goto("/events");
  // Off, every event slot is a "Soon" chip (a span); on, it is a button.
  test.skip((await page.locator('span[data-ask-brace="event"]').count()) > 0, "Brace AI is off in this build");
  const launcher = page.getByRole("button", { name: "Ask Brace AI" }).first();
  await expect(launcher).toBeVisible();

  let sent: { messages: { role: string; content: string }[]; context?: unknown } | null = null;
  await page.route("**/api/ai/chat", async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: STREAM.map((e) => JSON.stringify(e)).join("\n") + "\n" });
  });

  await launcher.click();
  const panel = page.getByRole("dialog", { name: "Brace AI" });
  await expect(panel).toBeVisible();
  await expect(panel.getByText(/^Live/)).toBeVisible();
  const box = panel.getByRole("textbox", { name: "Your question" });
  await box.fill("What does the crowd price for the Fed?");
  await panel.getByRole("button", { name: "Send" }).click();

  // The agent activity folds to one line once the answer is written; it opens to every read, timed.
  const activity = panel.getByRole("button", { name: /Agent activity · 2 reads/ });
  await expect(activity).toBeVisible();
  await expect(activity).toHaveAttribute("aria-expanded", "false");
  await activity.click();
  const steps = panel.getByRole("list", { name: "Data Brace AI read for this answer" });
  await expect(steps.getByText("Opened the event")).toBeVisible();
  await expect(steps.getByText("Fed decision", { exact: true })).toBeVisible();
  await expect(steps.getByText("25 bps increase 97% · moves 115 markets")).toBeVisible();
  await expect(steps.getByText("0.8s")).toBeVisible();

  await expect(panel.getByRole("link", { name: "Fed decision" }).first()).toHaveAttribute("href", "/e/fed-2026-12-09");
  await expect(panel.locator("strong", { hasText: "25 bps increase 97%" })).toBeVisible();
  // A link to a host Brace does not cite renders as text.
  await expect(panel.getByText("not a Brace link")).toBeVisible();
  await expect(panel.getByRole("link", { name: "not a Brace link" })).toHaveCount(0);
  expect(sent!.messages.at(-1)).toEqual({ role: "user", content: "What does the crowd price for the Fed?" });

  // The liq-odds read as a card, labelled modeled.
  const odds = panel.getByRole("region", { name: "Liq odds, SOL 20x long" });
  await expect(odds).toBeVisible();
  await expect(odds.getByText("Modeled")).toBeVisible();
  await expect(odds.getByText("9.9%")).toBeVisible();

  // Sources as official marks with their links, one per brand.
  const sources = panel.getByRole("group", { name: "Sources" });
  await expect(sources).toBeVisible();
  await expect(sources.getByRole("img", { name: "Polymarket" })).toBeVisible();
  await expect(sources.getByRole("img", { name: "Phoenix" })).toHaveCount(1);
  await expect(sources.getByRole("link", { name: /Federal Reserve/ })).toHaveAttribute("href", "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm");

  // Copy and retry under the answer, and the follow-ups the server offered.
  await expect(panel.getByRole("button", { name: "Copy the answer" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Ask again" })).toBeVisible();
  const next = panel.getByRole("list", { name: "Follow-up questions" });
  await expect(next.getByRole("button", { name: "What about a 20x SOL short?" })).toBeVisible();
  await next.getByRole("button", { name: "What about a 20x SOL short?" }).click();
  await expect.poll(() => sent?.messages.at(-1)?.content).toBe("What about a 20x SOL short?");
  expect(sent!.messages.length).toBe(3);

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  if (isMobile) await expect(page.getByRole("button", { name: "Ask Brace AI" }).first()).toBeVisible();
});

test("an event slot opens Brace AI about that event, its question offered first and nothing typed in", async ({ page }) => {
  await page.goto("/events");
  // The slot every event surface renders (app/_lib/ai.ts); a chip, not a button, when Brace AI is off.
  test.skip((await page.locator('span[data-ask-brace="event"]').count()) > 0, "Brace AI is off in this build");
  const slot = page.locator('button[data-ask-brace="event"]:visible').first();
  await expect(slot).toBeVisible();
  const id = await slot.getAttribute("data-ask-id");
  const title = (await slot.getAttribute("data-ask-title"))!;
  let context: unknown = null;
  let asked = "";
  await page.route("**/api/ai/chat", async (route) => {
    const body = route.request().postDataJSON();
    context = body.context;
    asked = body.messages.at(-1).content;
    await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: `${JSON.stringify({ t: "text", d: "Noted." })}\n${JSON.stringify({ t: "done", stop: "end" })}\n` });
  });
  await slot.click();
  const panel = page.getByRole("dialog", { name: "Brace AI" });
  // The context is a removable chip by the input; the input itself starts empty.
  await expect(panel.getByRole("button", { name: `Remove context: ${title}` })).toBeVisible();
  await expect(panel.getByRole("textbox", { name: "Your question" })).toHaveValue("");
  const first = panel.getByRole("list", { name: "Suggested questions" }).getByRole("button").first();
  await expect(first).toContainText(title);
  expect(context).toBeNull();
  await first.click();
  await expect(panel.getByText("Noted.")).toBeVisible();
  expect(context).toEqual({ kind: "event", id });
  expect(asked).toContain(title);
});
