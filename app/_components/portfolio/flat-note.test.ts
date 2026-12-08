import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { parseFills } from "../../_lib/portfolio";
import { flatNote } from "./flat-note";

/*
 * Under "No open positions.", a flat account's last week: inbox 011's account
 * (Dec 8 2026) was flat because Phoenix liquidated its SOL long on Dec 4, and
 * the page said only "No open positions.".
 */
const NOW = Date.parse("2026-12-08T16:00:00Z");
const OPEN = { marketSymbol: "SOL", signature: "o", timestamp: "2026-12-04T11:50:35Z", baseLotsBefore: "0", baseLotsAfter: "0.09", baseLotsDelta: "0.09", virtualQuoteLotsDelta: "-6.0336", price: "67.04", realizedPnl: "0", fees: "0.002112", tradeType: "market" };
const LIQ = { marketSymbol: "SOL", signature: "l", timestamp: "2026-12-04T22:47:31Z", baseLotsBefore: "0.09", baseLotsAfter: "0", baseLotsDelta: "-0.09", virtualQuoteLotsDelta: "6.0336", price: "56", realizedPnl: "-0.9936", fees: "0.001764", tradeType: "liquidation" };
const text = (n: unknown) => renderToStaticMarkup(n as ReactElement).replace(/<[^>]+>/g, "");

describe("flatNote", () => {
  it("names the liquidation, the closes and their realized PnL, with the way to the fills", () => {
    const fills = parseFills({ data: [LIQ, OPEN] });
    const html = renderToStaticMarkup(flatNote(fills, NOW, false, "/portfolio?tab=trades", 200) as ReactElement);
    expect(text(flatNote(fills, NOW, false, "/portfolio?tab=trades", 200))).toBe(
      "In the last 7 days you closed 1 trade, realized PnL −$0.99. Phoenix liquidated your SOL long on Dec 4 at $56.00. See trade history",
    );
    expect(html).toContain('href="/portfolio?tab=trades"');
    expect(text(flatNote(fills, NOW, true, "/w/x?tab=trades", 200))).toMatch(/this wallet closed 1 trade.*liquidated the SOL long/);
  });

  it("is a lower bound when the fills read stop inside the week, and absent when nothing closed in it", () => {
    const fills = parseFills({ data: [LIQ, OPEN] });
    expect(text(flatNote(fills, NOW, false, "/t", 2))).toMatch(/closed at least 1 trade, realized PnL on those/);
    expect(flatNote(fills, Date.parse("2026-12-20T00:00:00Z"), false, "/t", 200)).toBeNull();
    expect(flatNote(parseFills({ data: [OPEN] }), NOW, false, "/t", 200)).toBeNull();
    expect(flatNote(null, NOW, false, "/t", 200)).toBeNull();
  });
});
