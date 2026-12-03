import { describe, expect, it } from "vitest";
import { BACKTEST, pooled } from "./backtest";

describe("backtest", () => {
  it("reshapes the committed touch study into rows per symbol and release kind", () => {
    const sol = BACKTEST.rows.find((r) => r.symbol === "SOL" && r.kind === "cpi");
    expect(sol?.releases).toBeGreaterThan(0);
    expect(sol?.touched["2.00%"]?.event.n).toBe(2 * sol!.releases);
  });
  it("pools touches across rows", () => {
    const p = pooled(BACKTEST.rows, "2.00%");
    expect(p.event.n).toBeGreaterThan(0);
    expect(p.event.hit / p.event.n).toBeGreaterThan(p.quiet.hit / p.quiet.n);
  });
});
