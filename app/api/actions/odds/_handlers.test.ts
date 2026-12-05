import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, Position } from "@/lib/types";

// The reduce path with Phoenix, the builder and the risk context mocked:
// what it builds, for whom, and how it refuses. Nothing is signed or sent.
const getAccount = vi.fn();
const buildTransaction = vi.fn();
vi.mock("@/lib/phoenix", () => ({ getAccount: (...a: unknown[]) => getAccount(...a) }));
vi.mock("@/lib/trade/server/build", async () => ({
  buildTransaction: (...a: unknown[]) => buildTransaction(...a),
  TradeError: (await import("@/lib/trade/server/errors")).TradeError,
}));
vi.mock("@/app/_lib/walletOdds", () => ({
  riskContext: async () => ({ events: [], classOf: () => "crypto" }),
  walletOdds: async (address: string) => ({ address, owner: address, asOf: 0, phoenix: "none", lines: [] }),
}));

const { FRESH_READ_MS, postAction, withDeadline } = await import("./_handlers");

const W = "J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH";
const OTHER = "CHq7sweZ5nvSsbAi43CaSd55zdoWwbZ77QFiHvTtSnVv";

const pos = (o: Partial<Position>): Position =>
  ({ id: `${W}:0:0:SOL`, symbol: "SOL", side: "long", size: 100, entryPrice: 60, markPrice: 60, notional: 6_000, collateral: 750, leverage: 8, maintenanceRate: 0.02, marginMode: "cross", subaccountIndex: 0, otherMaintenanceMargin: 0, unrealizedPnl: 0, phoenixLiquidationPrice: null, ...o }) as Position;
const account = (positions: Position[]) => ({ authority: W, positions, empty: false }) as unknown as Account;

let ip = 0;
const post = (query: string, signer: unknown = W) =>
  postAction(
    new Request(`https://brace.example/api/actions/odds?${query}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": `10.0.0.${++ip}` },
      body: JSON.stringify({ account: signer }),
    }),
  );

beforeEach(() => {
  getAccount.mockReset();
  buildTransaction.mockReset();
  buildTransaction.mockResolvedValue({ transaction: "AQAB", summary: "Sell 37.5 SOL at market (reduce-only)", simulation: { ok: true } });
});

describe("POST do=reduce", () => {
  it("builds a reduce-only order on the signer's own position, sized to the link's leverage, from a fresh read", async () => {
    getAccount.mockResolvedValue(account([pos({}), pos({ id: "s", symbol: "SOL", subaccountIndex: 2, side: "short", size: 10, leverage: 3 })]));
    const res = await post(`do=reduce&key=SOL-0&lev=5&w=${W}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(getAccount).toHaveBeenCalledWith(W, { noResolve: true });
    expect(buildTransaction).toHaveBeenCalledTimes(1);
    const req = buildTransaction.mock.calls[0][0];
    expect(req).toMatchObject({ action: "order", authority: W, symbol: "SOL", subaccountIndex: 0, side: "sell", reduceOnly: true });
    // 8x → 5x keeps 5/8 of it: sell 37.5 of 100.
    expect(req.size).toBeCloseTo(37.5, 9);
    expect(((await res.json()) as { type: string; transaction: string }).transaction).toBe("AQAB");
  });

  it("buys back a short", async () => {
    getAccount.mockResolvedValue(account([pos({ side: "short", subaccountIndex: 3 })]));
    expect((await post(`do=reduce&key=SOL-3&lev=2&w=${W}`)).status).toBe(200);
    expect(buildTransaction.mock.calls[0][0]).toMatchObject({ side: "buy", subaccountIndex: 3, reduceOnly: true });
    expect(buildTransaction.mock.calls[0][0].size).toBeCloseTo(75, 9);
  });

  it("refuses another signer's tap on a wallet's card before reading anything", async () => {
    const res = await post(`do=reduce&key=SOL-0&lev=5&w=${W}`, OTHER);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { message: string }).message).toMatch(/My liq odds/);
    expect(getAccount).not.toHaveBeenCalled();
    expect(buildTransaction).not.toHaveBeenCalled();
  });

  it("refuses what it cannot size: no position, already under the target, a failed or slow read", async () => {
    getAccount.mockResolvedValue(account([pos({ leverage: 4 })]));
    expect((await post(`do=reduce&key=BTC-0&lev=2&w=${W}`)).status).toBe(404);
    expect((await post(`do=reduce&key=SOL-0&lev=5&w=${W}`)).status).toBe(409);
    getAccount.mockRejectedValue(new Error("Phoenix 500"));
    expect((await post(`do=reduce&key=SOL-0&lev=2&w=${W}`)).status).toBe(503);
    expect(buildTransaction).not.toHaveBeenCalled();
  });

  it("answers a 503 inside the function's budget when Phoenix hangs", async () => {
    vi.useFakeTimers();
    try {
      getAccount.mockReturnValue(new Promise(() => {}));
      const pending = post(`do=reduce&key=SOL-0&lev=2&w=${W}`);
      await vi.advanceTimersByTimeAsync(FRESH_READ_MS + 1);
      expect((await pending).status).toBe(503);
    } finally {
      vi.useRealTimers();
    }
  });

  it("passes on Phoenix's refusal and reports upstream failures as 502, CORS on", async () => {
    getAccount.mockResolvedValue(account([pos({})]));
    buildTransaction.mockResolvedValueOnce({ transaction: "AQAB", summary: "", simulation: { ok: false, error: "Insufficient margin" } });
    const refused = await post(`do=reduce&key=SOL-0&lev=5&w=${W}`);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ message: "Insufficient margin" });
    buildTransaction.mockRejectedValueOnce(new Error("fetch failed"));
    const down = await post(`do=reduce&key=SOL-0&lev=5&w=${W}`);
    expect(down.status).toBe(502);
    expect(down.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("rejects malformed links and bodies with a spec error", async () => {
    for (const q of [`do=reduce&key=SOL-0&lev=5`, `do=reduce&key=SOL&lev=5&w=${W}`, `do=reduce&key=SOL-0&lev=0.5&w=${W}`, `do=reduce&key=SOL-0&lev=NaN&w=${W}`]) {
      expect((await post(q)).status).toBe(400);
    }
    expect((await post(`do=reduce&key=SOL-0&lev=5&w=${W}`, null)).status).toBe(400);
    expect(getAccount).not.toHaveBeenCalled();
  });
});

describe("withDeadline", () => {
  it("is the value, or null on failure or timeout", async () => {
    expect(await withDeadline(Promise.resolve(1), 50)).toBe(1);
    expect(await withDeadline(Promise.reject(new Error("x")), 50)).toBeNull();
    expect(await withDeadline(new Promise(() => {}), 5)).toBeNull();
  });
});
