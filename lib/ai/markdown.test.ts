import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, safeHref } from "./markdown";

describe("safeHref", () => {
  it("keeps Brace paths and cited https hosts, drops everything else", () => {
    expect(safeHref("/e/fed-2026-12-09")).toEqual({ href: "/e/fed-2026-12-09", external: false });
    expect(safeHref("https://polymarket.com/event/x")).toEqual({ href: "https://polymarket.com/event/x", external: true });
    expect(safeHref("https://www.federalreserve.gov/a")?.external).toBe(true);
    expect(safeHref("https://brace-beta.vercel.app/markets/SOL")).toEqual({ href: "/markets/SOL", external: false });
    expect(safeHref("https://bracemarkets.com/markets/SOL")).toEqual({ href: "/markets/SOL", external: false });
    expect(safeHref("https://www.bracemarkets.com/e/fed-2026-12-09")).toEqual({ href: "/e/fed-2026-12-09", external: false });
    expect(safeHref("https://bracemarkets.com//evil.example/x")).toBeNull();
    expect(safeHref("https://bracemarkets.com.evil.io/")).toBeNull();
    expect(safeHref("//evil.com/x")).toBeNull();
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("http://polymarket.com")).toBeNull();
    expect(safeHref("https://polymarket.com.evil.io/")).toBeNull();
    expect(safeHref("https://user:pw@polymarket.com/")).toBeNull();
    expect(safeHref("https://evil.com/?polymarket.com")).toBeNull();
    // A Brace URL whose path would leave the site.
    expect(safeHref("https://brace-beta.vercel.app//evil.example/x")).toBeNull();
    expect(safeHref("https://brace-beta.vercel.app/\\evil.example")).toBeNull();
    expect(safeHref("https://brace-beta.vercel.app/e/fed-2026-12-09#crowd")).toEqual({ href: "/e/fed-2026-12-09#crowd", external: false });
    // Paths that resolve off-site once dot segments are applied.
    for (const p of ["/..//evil.example", "/.//evil.example", "/%2e%2e//evil.example", "/a/..//evil.example", "https://brace-beta.vercel.app/..//evil.example"]) expect(safeHref(p)).toBeNull();
    expect(safeHref("/markets/../e/fed-2026-12-09")).toEqual({ href: "/e/fed-2026-12-09", external: false });
    expect(safeHref("/events?cat=rates")).toEqual({ href: "/events?cat=rates", external: false });
  });
});

describe("parseMarkdown", () => {
  it("parses inline marks and safe links, unwrapping unsafe ones", () => {
    expect(parseInline("**94%** on [Fed](/e/fed) and [win](https://evil.com) `x`")).toEqual([
      { k: "b", c: [{ k: "text", v: "94%" }] },
      { k: "text", v: " on " },
      { k: "link", href: "/e/fed", external: false, c: [{ k: "text", v: "Fed" }] },
      { k: "text", v: " and " },
      { k: "text", v: "win" },
      { k: "text", v: " " },
      { k: "code", v: "x" },
    ]);
  });
  it("parses paragraphs, lists, headings and tables", () => {
    const md = "## Next up\nThe Fed is\nWednesday.\n\n- one\n- two\n\n1. a\n2. b\n\n| Market | Odds |\n|---|---|\n| SOL | 9.9% |\n| ETH | 15% |";
    const b = parseMarkdown(md);
    expect(b.map((x) => x.k)).toEqual(["p", "p", "ul", "ol", "table"]);
    expect(b[1]).toEqual({ k: "p", c: [{ k: "text", v: "The Fed is Wednesday." }] });
    const t = b[4] as Extract<(typeof b)[number], { k: "table" }>;
    expect(t.rows).toHaveLength(2);
    expect(t.rows[1]![1]).toEqual([{ k: "text", v: "15%" }]);
  });
  it("keeps an all-bold line as its own heading paragraph", () => {
    expect(parseMarkdown("**Highest liq odds**\nThese are Brace's figures.")).toEqual([
      { k: "p", c: [{ k: "b", c: [{ k: "text", v: "Highest liq odds" }] }] },
      { k: "p", c: [{ k: "text", v: "These are Brace's figures." }] },
    ]);
  });
  it("never produces raw HTML", () => {
    const b = parseMarkdown("<img src=x onerror=alert(1)>");
    expect(b).toEqual([{ k: "p", c: [{ k: "text", v: "<img src=x onerror=alert(1)>" }] }]);
  });
});
