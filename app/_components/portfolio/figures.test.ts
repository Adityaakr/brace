import { describe, expect, it } from "vitest";
import raw from "@/lib/phoenix/__fixtures__/state-cross-sol.json";
import type { RawTraderState } from "@/lib/phoenix/api";
import { parseTerminalAccount, type MarketSpec } from "@/lib/terminal/account";
import { signedPct, signedUsd, usd } from "@/lib/terminal/format";
import { fmtUsd } from "../../_lib/format";
import { figuresOf, fundsBlocked, playStep, positionView, settled, stateSummary, subsOf, type WindowStats } from "./figures";

const SOL: MarketSpec = {
  symbol: "SOL",
  baseLotsDecimals: 2,
  tickSize: 1,
  tiers: [{ maxLeverage: 25, maxSizeBase: 1e9, initialMarginRate: 0.04 }],
  maintenanceFactor: 0.5,
  takerFee: 0.00035,
  makerFee: 0,
  maxLeverage: 25,
  isolatedOnly: false,
};
const acct = parseTerminalAccount(raw as unknown as RawTraderState, new Map([["SOL", SOL]]), 1);
const empty: WindowStats = { range: "7d", pnl: null, fees: null, funding: null, feesFromFills: 0.0021, volume: "$6.03", netDeposits: 1 };

describe("account card figures for a fresh account (no hourly PnL series yet)", () => {
  const f = figuresOf(acct, empty);

  it("shows PnL since the first deposit instead of a dash", () => {
    expect(f.pnl.label).toBe("PnL (since first deposit)");
    expect(f.pnl.value).toBeCloseTo(0.958288 - 1, 6);
  });
  it("takes fees from the fills and funding from the open positions", () => {
    expect(f.fees.value).toBeCloseTo(0.0021, 6);
    expect(f.funding).toEqual({ label: "Funding (open positions)", value: 0 });
  });
  it("labels margin as initial over equity, with maintenance beside it", () => {
    expect(f.marginUsed).toBeCloseTo(0.23976 / 0.958288, 6);
    expect(f.maintUsed).toBeCloseTo(0.11988 / 0.958288, 6);
    expect(f.withdrawable).toBeCloseTo(0.718528, 6);
  });
  it("uses Phoenix's series when there is one", () => {
    const g = figuresOf(acct, { ...empty, pnl: 1.5, fees: 0.2, funding: -0.1 });
    expect(g.pnl).toEqual({ label: "PnL (7d)", value: 1.5 });
    expect(g.fees.value).toBe(0.2);
    expect(g.funding).toEqual({ label: "Funding (7d)", value: -0.1 });
  });
  it("knows nothing (not zero) before the account is read", () => {
    const g = figuresOf(null, empty);
    expect(g.equity).toBeNull();
    expect(g.withdrawable).toBeNull();
    expect(g.marginUsed).toBeNull();
  });
});

describe("funds buttons say why they are unavailable", () => {
  it("withdraw works for an account with free margin", () => {
    expect(fundsBlocked("withdraw", { active: true, loading: false, withdrawable: 0.72, subs: 1 })).toBeNull();
    expect(fundsBlocked("deposit", { active: false, loading: false, withdrawable: null, subs: 0 })).toBeNull();
  });
  it("explains transfer with only a cross account, and withdraw with no free margin", () => {
    expect(fundsBlocked("transfer", { active: true, loading: false, withdrawable: 0.72, subs: subsOf(acct).length })).toMatch(/only cross margin/);
    expect(fundsBlocked("withdraw", { active: true, loading: false, withdrawable: 0, subs: 1 })).toMatch(/Nothing withdrawable/);
    expect(fundsBlocked("withdraw", { active: false, loading: false, withdrawable: null, subs: 0 })).toMatch(/deposit first/);
  });
});

describe("position card", () => {
  const p = acct.account.positions[0]!;
  const v = positionView(p, acct, 0.5, []);
  it("margin is the position's initial margin, ROE is PnL over it", () => {
    expect(v.margin).toBeCloseTo(0.23976, 6);
    expect(v.roe).toBeCloseTo(-0.0396 / 0.23976, 6);
  });
  it("liq price is Phoenix's, with the move it takes from the mark", () => {
    expect(v.liq).toBeCloseTo(57.09, 6);
    expect(v.liqMove).toBeCloseTo(57.09 / 66.6 - 1, 6);
    expect(signedPct(v.liqMove, 1)).toBe("−14.3%");
  });
  it("funding is zero, not unknown, once the account is read", () => {
    expect(v.funding).toBe(0);
    expect(positionView(p, null, 0.5, []).funding).toBeNull();
  });
});

describe("no signed zero", () => {
  it("figures that round to zero carry no sign", () => {
    expect(fmtUsd(-0.004, { cents: true, sign: true })).toBe("$0.00");
    expect(fmtUsd(-0.04, { cents: true, sign: true })).toBe("−$0.04");
    expect(fmtUsd(0.3, { sign: true })).toBe("+$0.30");
    expect(signedUsd(-0.0004)).toBe("$0.00");
    expect(signedUsd(-0.0396)).toBe("−$0.04");
    expect(usd(-0.001)).toBe("$0.00");
    expect(signedPct(-0.000001, 1)).toBe("0.0%");
  });
});

describe("other wallets: what a raw trader state holds", () => {
  it("counts open positions in every subaccount and sums equity", () => {
    const sum = stateSummary(raw)!;
    expect(sum.positions).toBe(1);
    expect(sum.equity).toBeCloseTo(0.958288, 6);
    expect(sum.active).toBe(true);
  });
  it("reads a wallet Phoenix has never seen as no account, and junk as nothing", () => {
    expect(stateSummary({ authority: "x", snapshot: { capabilities: { state: "uninitialized" }, subaccounts: [] } })).toEqual({ positions: 0, equity: 0, active: false });
    expect(stateSummary(null)).toBeNull();
    expect(stateSummary({ snapshot: "x" })).toBeNull();
    expect(stateSummary({ snapshot: { subaccounts: [null, { positions: [{ basePositionLots: "abc" }, { basePositionLots: "0" }, { basePositionLots: "-5" }] }] } })).toMatchObject({ positions: 1 });
  });
});

describe("after a transaction: has Phoenix shown it yet?", () => {
  const acct = (fetchedAt: number, slot: number) => ({ fetchedAt, account: { slot } });
  it("waits for a read at or past the slot it confirmed in", () => {
    expect(settled({ slot: 100, since: 1_000 }, acct(2_000, 99))).toBe(false);
    expect(settled({ slot: 100, since: 1_000 }, acct(2_000, 100))).toBe(true);
    // A read from before the transaction never counts, whatever its slot.
    expect(settled({ slot: 100, since: 1_000 }, acct(900, 120))).toBe(false);
  });
  it("without a slot (the wallet sent it), takes a read a few seconds later", () => {
    expect(settled({ slot: null, since: 1_000 }, acct(2_000, 5))).toBe(false);
    expect(settled({ slot: null, since: 1_000 }, acct(4_000, 5))).toBe(true);
  });
});

describe("Timeout plays, in words", () => {
  it("says what each phase does next", () => {
    expect(playStep({ phase: "waiting-cut", opensAt: "1796760000" })).toMatch(/^cuts from Dec \d+, .* ET$/);
    expect(playStep({ phase: "cut-due", closesAt: "1796760000" })).toMatch(/^cutting now, until/);
    expect(playStep({ phase: "waiting-restore", opensAt: "1796760000" })).toMatch(/^cut; restores from/);
    expect(playStep({ phase: "restore-due", closesAt: "1796760000" })).toMatch(/^restoring now/);
    expect(playStep({ phase: "done" })).toBe("done");
    expect(playStep({ phase: "expired" })).toBe("expired");
  });
});

