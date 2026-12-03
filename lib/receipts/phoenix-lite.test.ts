import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { fetchAccountLite, fetchMarks, normaliseTraderState, type RawTraderState } from "./phoenix-lite";

const load = <T>(n: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`./__fixtures__/${n}`, import.meta.url)), "utf8")) as T;
const states = load<Record<string, RawTraderState>>("trader-states.json");
const marksRaw = load<{ markets: Array<{ symbol: string; mark_price: number }> }>("marks.json");
const marks = new Map(marksRaw.markets.map((m) => [m.symbol, m.mark_price]));

describe("normaliseTraderState on recorded mainnet wallets", () => {
  const accounts = Object.values(states).map((s) => normaliseTraderState(s, marks, 0));
  const positions = accounts.flatMap((a) => a.positions);

  it("finds open positions with sane fields", () => {
    expect(positions.length).toBeGreaterThan(50);
    for (const p of positions) {
      expect(p.notional).toBeGreaterThan(0);
      expect(p.size).toBeGreaterThan(0);
      expect(["long", "short"]).toContain(p.side);
      expect(p.maintenanceRate).toBeGreaterThanOrEqual(0);
      expect(p.maintenanceRate).toBeLessThan(0.5);
      if (p.phoenixLiquidationPrice !== null) expect(p.phoenixLiquidationPrice).toBeGreaterThan(0);
    }
  });

  it("labels subaccount 0 as cross and others as isolated", () => {
    for (const p of positions) expect(p.marginMode).toBe(p.subaccountIndex === 0 ? "cross" : "isolated");
    expect(new Set(positions.map((p) => p.id)).size).toBe(positions.length);
  });

  it("treats a wallet with no subaccounts as empty", () => {
    expect(normaliseTraderState({ authority: "x", snapshot: { subaccounts: [] } }, marks, 0).empty).toBe(true);
  });
});

describe("fetchers", () => {
  it("read marks and one trader state", async () => {
    const [addr, state] = Object.entries(states)[0]!;
    const fetchImpl = (async (url: string) =>
      new Response(JSON.stringify(url.includes("/markets/stats") ? marksRaw : state))) as typeof fetch;
    const m = await fetchMarks({ fetchImpl });
    expect(m.get("SOL")).toBeGreaterThan(0);
    const a = await fetchAccountLite(addr, m, { fetchImpl, now: 5 });
    expect(a.authority).toBe(addr);
    expect(a.fetchedAt).toBe(5);
  });
});
