import { describe, expect, it } from "vitest";
import raw from "@/lib/phoenix/__fixtures__/state-cross-sol.json";
import type { RawTraderState } from "@/lib/phoenix/api";
import { parseTerminalAccount, type MarketSpec } from "@/lib/terminal/account";
import { loadAccount, SAVED_MAX_AGE_MS, saveAccount } from "./saved";

const STATE = raw as unknown as RawTraderState;
const OWNER = STATE.authority;
const SOL: MarketSpec = { symbol: "SOL", baseLotsDecimals: 2, tickSize: 1, tiers: [{ maxLeverage: 25, maxSizeBase: 1e9, initialMarginRate: 0.04 }], maintenanceFactor: 0.5, takerFee: 0.00035, makerFee: 0, maxLeverage: 25, isolatedOnly: false };
const specs = new Map([["SOL", SOL]]);

function memory() {
  const m = new Map<string, string>();
  return { m, s: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } };
}

describe("the last good account kept in this browser", () => {
  it("round-trips the account, positions and all", () => {
    const { s } = memory();
    const a = parseTerminalAccount(STATE, specs, 1_000);
    saveAccount(a, s);
    const back = loadAccount(OWNER, 2_000, s)!;
    expect(back.account.positions).toHaveLength(1);
    expect(back.account.positions[0]).toMatchObject({ symbol: "SOL", side: "long", size: 0.09 });
    expect(back.withdrawable).toBeCloseTo(a.withdrawable, 9);
    expect(back.fetchedAt).toBe(1_000);
  });

  it("restores Infinity leverage that JSON turned into null", () => {
    const { s } = memory();
    const a = parseTerminalAccount(STATE, specs, 1_000);
    a.account.positions[0]!.leverage = Infinity;
    saveAccount(a, s);
    expect(loadAccount(OWNER, 2_000, s)!.account.positions[0]!.leverage).toBe(Infinity);
  });

  it("drops a copy that is too old, belongs to someone else, or does not parse", () => {
    const { s, m } = memory();
    saveAccount(parseTerminalAccount(STATE, specs, 1_000), s);
    expect(loadAccount(OWNER, 1_000 + SAVED_MAX_AGE_MS + 1, s)).toBeNull();
    expect(m.has(`brace.portfolio.v1:${OWNER}`)).toBe(false);

    m.set("brace.portfolio.v1:Other", JSON.stringify({ ...parseTerminalAccount(STATE, specs, 1_000) }));
    expect(loadAccount("Other", 2_000, s)).toBeNull();

    m.set(`brace.portfolio.v1:${OWNER}`, "{not json");
    expect(loadAccount(OWNER, 2_000, s)).toBeNull();

    m.set(`brace.portfolio.v1:${OWNER}`, JSON.stringify({ authority: OWNER, fetchedAt: 1_000, account: { authority: OWNER, positions: [{ symbol: 1 }] }, orders: [] }));
    expect(loadAccount(OWNER, 2_000, s)).toBeNull();
  });

  it("keeps four wallets at most, most recent first", () => {
    const { s, m } = memory();
    const a = parseTerminalAccount(STATE, specs, 1_000);
    for (const owner of ["A", "B", "C", "D", "E"]) saveAccount({ ...a, authority: owner, account: { ...a.account, authority: owner } }, s);
    expect(JSON.parse(m.get("brace.portfolio.v1.index")!)).toEqual(["E", "D", "C", "B"]);
    expect(m.has("brace.portfolio.v1:A")).toBe(false);
    expect(loadAccount("E", 2_000, s)?.authority).toBe("E");
  });

  it("does nothing without storage", () => {
    expect(() => saveAccount(parseTerminalAccount(STATE, specs, 1), null)).not.toThrow();
    expect(loadAccount(OWNER, 2, null)).toBeNull();
  });
});
