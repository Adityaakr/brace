import { describe, expect, it } from "vitest";
import { eventName, eventQuestions, openRequestFor, pageQuestions } from "./pages";

describe("per-page Brace AI questions", () => {
  it("asks about the user's book on an event page, with the event as context", () => {
    const r = openRequestFor("/e/fed-2026-12-09");
    expect(r.context).toEqual({ kind: "event", id: "fed-2026-12-09" });
    expect(r.label).toBe("Fed decision");
    expect(r.prompt).toBe("What does the Fed decision do to my book?");
  });

  it("names events from their calendar id, and says this release when it cannot", () => {
    expect(eventName("earnings-avgo-2026-12-09")).toBe("AVGO earnings");
    expect(eventName("cpi-2026-12-10")).toBe("CPI");
    expect(eventName("jobs-2027-01-08")).toBe("the jobs report");
    expect(eventName("mystery-2026-12-10")).toBeNull();
    expect(eventName("fed")).toBeNull();
    const q = eventQuestions("cpi-2026-12-10");
    expect(q.label).toBe("CPI");
    expect(q.more[0]).toBe("When is CPI, and what does the crowd price?");
    const unknown = openRequestFor("/e/mystery-2026-12-10");
    expect(unknown.label).toBe("This event");
    expect(unknown.prompt).toBe("What does this release do to my book?");
  });

  it("names the market on trade and market pages", () => {
    for (const path of ["/trade/SOL", "/markets/sol", "/trade/SOL/"]) {
      const r = openRequestFor(path);
      expect(r.context).toEqual({ kind: "market", symbol: "SOL" });
      expect(r.label).toBe("SOL");
      expect(r.prompt).toContain("20x SOL long");
    }
  });

  it("gives every product page its own question and a page context", () => {
    const paths = ["/portfolio", "/board", "/events", "/markets", "/predictions", "/hedge", "/receipts", "/calibration", "/alerts", "/trade", "/app"];
    const prompts = new Set<string>();
    for (const p of paths) {
      const r = openRequestFor(p);
      expect(r.prompt, p).toBeTruthy();
      expect(r.prompt!.length, p).toBeLessThan(140);
      prompts.add(r.prompt!);
      expect(r.context, p).toEqual({ kind: "page", path: p });
    }
    // Receipts and calibration share one question; the rest are distinct.
    expect(prompts.size).toBe(paths.length - 1);
  });

  it("clears the context on the landing page and ignores query strings", () => {
    expect(openRequestFor("/").context).toBeNull();
    expect(openRequestFor("/portfolio?tab=risk").prompt).toBe(pageQuestions("/portfolio").prompt);
  });

  it("tells a read-only wallet page from its Neutralize ticket", () => {
    expect(pageQuestions("/w/9Rru1111111111111111111111111111111111/n/SOL-0").label).toBe("Neutralize");
    expect(pageQuestions("/w/9Rru1111111111111111111111111111111111").label).toBe("This wallet");
  });

  it("falls back to the home questions on unknown pages, with three extra suggestions everywhere", () => {
    expect(pageQuestions("/terms").label).toBe("Brace Markets");
    for (const p of ["/", "/portfolio", "/e/cpi-2026-12-10", "/trade/BTC", "/nope"]) expect(pageQuestions(p).more).toHaveLength(3);
  });

  it("keeps page paths inside the chat API's path rule", () => {
    const PATH = /^\/[A-Za-z0-9/_\-.]{0,120}$/;
    for (const p of ["/w/9Rru1111111111111111111111111111111111", "/r/jobs-2026-12-04", "/alerts"]) {
      const c = openRequestFor(p).context;
      if (c && c.kind === "page") expect(PATH.test(c.path)).toBe(true);
    }
  });
});
