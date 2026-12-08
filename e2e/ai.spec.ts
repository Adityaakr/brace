import { expect, test } from "@playwright/test";

// Brace AI's panel against a scripted stream (no model call). The assistant
// is off unless BRACE_AI_ENABLED is set (at build and at run time), so this
// skips where it is off (CI by default).
const STREAM = [
  { t: "meta", id: "e2e", model: "claude-sonnet-5-5" },
  { t: "tool", name: "get_event", label: "Reading the event" },
  { t: "text", d: "The [Fed decision](/e/fed-2026-12-09) is Wednesday. Polymarket prices **25 bps increase 97%**.\n\n" },
  { t: "text", d: "- SOL at 20x: 9.9% (Brace's model)\n- [not a Brace link](https://evil.example/x)" },
  {
    t: "cards",
    cards: [{ kind: "event", id: "fed-2026-12-09", href: "/e/fed-2026-12-09", title: "Fed decision", at: "2026-12-09T19:00:00.000Z", timeKnown: true, impact: "high", category: "rates" }],
  },
  { t: "sources", sources: ["Federal Reserve", "polymarket", "phoenix", "Phoenix market (ANT)"] },
  { t: "done", stop: "end" },
];

test("Brace AI opens from the events page, streams a grounded answer with safe links, and closes on Escape", async ({ page, isMobile }) => {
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
  await panel.getByRole("textbox", { name: "Your question" }).fill("What does the crowd price for the Fed?");
  await panel.getByRole("button", { name: "Send" }).click();

  // A scripted stream lands at once, so the step shows in the answer's reasoning summary: open it.
  await panel.locator("details summary").first().click();
  await expect(panel.getByText("Reading the event")).toBeVisible();
  await expect(panel.getByRole("link", { name: "Fed decision" }).first()).toHaveAttribute("href", "/e/fed-2026-12-09");
  await expect(panel.locator("strong", { hasText: "25 bps increase 97%" })).toBeVisible();
  // A link to a host Brace does not cite renders as text.
  await expect(panel.getByText("not a Brace link")).toBeVisible();
  await expect(panel.getByRole("link", { name: "not a Brace link" })).toHaveCount(0);
  expect(sent!.messages.at(-1)).toEqual({ role: "user", content: "What does the crowd price for the Fed?" });
  // Sources as official marks (app/_lib/ai.ts contract), one per brand.
  const sourcesLine = panel.locator("p", { hasText: "Sources:" });
  await expect(sourcesLine).toBeVisible();
  await expect(sourcesLine.getByRole("img", { name: "Polymarket" })).toBeVisible();
  await expect(sourcesLine.getByRole("img", { name: "Phoenix" })).toHaveCount(1);

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  if (isMobile) await expect(page.getByRole("button", { name: "Ask Brace AI" }).first()).toBeVisible();
});

test("an event slot opens Brace AI about that event, with its question ready to send", async ({ page }) => {
  await page.goto("/events");
  // The slot every event surface renders (app/_lib/ai.ts); a chip, not a button, when Brace AI is off.
  test.skip((await page.locator('span[data-ask-brace="event"]').count()) > 0, "Brace AI is off in this build");
  const slot = page.locator('button[data-ask-brace="event"]:visible').first();
  await expect(slot).toBeVisible();
  const id = await slot.getAttribute("data-ask-id");
  const title = (await slot.getAttribute("data-ask-title"))!;
  let context: unknown = null;
  await page.route("**/api/ai/chat", async (route) => {
    context = route.request().postDataJSON().context;
    await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: `${JSON.stringify({ t: "text", d: "Noted." })}\n${JSON.stringify({ t: "done", stop: "end" })}\n` });
  });
  await slot.click();
  const panel = page.getByRole("dialog", { name: "Brace AI" });
  await expect(panel.getByText("About:")).toBeVisible();
  // The question is filled in, never sent on its own.
  await expect(panel.getByRole("textbox", { name: "Your question" })).toHaveValue(new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  expect(context).toBeNull();
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("Noted.")).toBeVisible();
  expect(context).toEqual({ kind: "event", id });
});
