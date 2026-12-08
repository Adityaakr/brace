import { describe, expect, it } from "vitest";
import { JOBS_TEST_EVENT, solLong20x } from "@/lib/odds/fixtures";
import { hedgeTicket, shieldTicket, stressMove, timeoutTicket } from "@/lib/trade/plays";
import { contextOf, toTicketSeed } from "@/lib/trade/seed";
import type { Account, Position } from "@/lib/types";
import { actionSummary, compareRows, distanceMeter, keptFraction, playStatus, recommend, timeline, verdict } from "./neutralize";

const MIN = 60_000;

function seedFor(position: Position, crossFree = 700) {
  const account: Account = {
    authority: "W",
    slot: 1,
    fetchedAt: 0,
    positions: [position],
    cross: { equity: crossFree + 200, maintenanceMargin: 100, initialMargin: 200, riskTier: "safe" },
    totalEquity: 1_400,
    empty: false,
  };
  return toTicketSeed({
    account,
    position,
    event: JOBS_TEST_EVENT,
    takerFee: 0.00035,
    book: null,
    builderFeeBps: 0,
    flightRouted: false,
    defaultSlippageBps: 50,
    maxSlippageBps: 300,
    solUsd: 150,
    demo: false,
  });
}

describe("Neutralize view", () => {
  const isolated = seedFor(solLong20x({ subaccountIndex: 1 }));
  const ctx = contextOf(isolated);
  const timeout = timeoutTicket(ctx, { targetLeverage: 5 });
  const shield = shieldTicket(ctx, { amount: 700 });

  it("offers Timeout as signed Phoenix orders and keeps the sign-once program labelled devnet", () => {
    const st = playStatus("timeout", isolated);
    expect(st.tone).toBe("live");
    expect(st.label).toBe("Available");
    expect(st.note).toMatch(/^Timeout cuts your leverage now\. When the window closes, we'll send you a one-tap restore\./);
    expect(st.note).toMatch(/sign-once Timeout program is on devnet only, not on mainnet yet/);
  });

  it("says why Shield cannot run on a cross position", () => {
    const cross = seedFor(solLong20x({ subaccountIndex: 0, marginMode: "cross" }));
    expect(playStatus("shield", cross)).toMatchObject({ tone: "blocked", label: "Isolated only" });
    expect(playStatus("shield", isolated)).toMatchObject({ tone: "live" });
    expect(playStatus("hedge", { ...isolated, demo: true })).toMatchObject({ tone: "demo" });
  });

  it("names World as the venue for a Fed hedge and a SOL floor, and never Kalshi", () => {
    const fed = { ...isolated, event: { ...isolated.event, id: "fed-2026-12-09" } };
    const cpi = { ...isolated, event: { ...isolated.event, id: "cpi-2026-12-10" } };
    expect(playStatus("hedge", fed).note).toMatch(/World's market on the decision/);
    expect(playStatus("hedge", cpi).note).toMatch(/World when it lists a market/);
    expect(playStatus("hedge", cpi).note).not.toMatch(/Kalshi/);
    expect(playStatus("floor", cpi).note).toMatch(/World's hourly SOL Up\/Down round/);
    const mu = { ...cpi, position: { ...cpi.position, symbol: "MU" } };
    expect(playStatus("floor", mu).note).toMatch(/World when it runs an Up\/Down round/);
    expect(playStatus("floor", mu).note).not.toMatch(/Kalshi/);
  });

  it("recommends Shield when it gets the odds as low as Timeout with no trading fee", () => {
    const rec = recommend(timeout, shield, "Jobs");
    expect(shield.after.withEvent).toBeLessThan(timeout.before.withEvent);
    expect(rec.play).toBe("shield");
    expect(rec.why).toMatch(/no trading fee/);
  });

  it("recommends Timeout when Shield cannot run, and Hedge when there is nothing to cut", () => {
    const cross = seedFor(solLong20x({ subaccountIndex: 0, marginMode: "cross" }));
    const c = contextOf(cross);
    const t = timeoutTicket(c, { targetLeverage: 5 });
    const sh = shieldTicket(c, { amount: 700 });
    expect(recommend(t, sh, "Jobs").play).toBe("timeout");
    const flat = timeoutTicket(c, { targetLeverage: 40 });
    expect(flat.executable).toBe(false);
    expect(recommend(flat, sh, "Jobs").play).toBe("hedge");
  });

  it("explains the pick by what moves: odds when they change, else worst case and liq distance", () => {
    const changed = recommend(timeout, shieldTicket(ctx, { amount: 0 }), "Jobs");
    expect(changed.why).toMatch(/^Takes liq odds through Jobs from \S+ to \S+ for \$[\d.,]+, then restores your size\.$/);
    const quiet = { ...timeout, before: { ...timeout.before, withEvent: 0.00001 }, after: { ...timeout.after, withEvent: 0.000001 } };
    const flat = recommend(quiet, shieldTicket(ctx, { amount: 0 }), "Jobs");
    expect(flat.why).toMatch(/^Cuts the worst case from \$[\d.,]+ to \$[\d.,]+ and moves liq to \d+\.\d% away for/);
  });

  it("reads the odds as a decision with the band word", () => {
    const v = verdict(timeout, "Jobs");
    expect(["calm", "watch", "danger", "critical"]).toContain(v.band);
    expect(v.body).toContain("Jobs");
  });

  it("builds before → after rows straight from the ticket", () => {
    const kept = keptFraction(timeout, 20, 5);
    expect(kept).toBe(0.25);
    const rows = compareRows(timeout, "long", kept);
    expect(rows.map((r) => r.key)).toEqual(["odds", "liq", "worst", "size", "cost"]);
    const odds = rows[0]!;
    expect(odds.better).toBe(true);
    expect(rows.find((r) => r.key === "size")!.after).toBe("25%");
    expect(rows.find((r) => r.key === "liq")!.afterSub).toMatch(/away$/);
    // Hedge keeps full size and leaves the perp's odds alone.
    const h = hedgeTicket(ctx, null);
    const hr = compareRows(h, "long", keptFraction(h, 20, 5));
    expect(hr.find((r) => r.key === "size")!.after).toBe("100%");
    expect(hr[0]!.better).toBeNull();
  });

  it("places liquidation against a 3σ move on one track", () => {
    const m = distanceMeter(timeout, isolated.model);
    expect(m.stress).toBeCloseTo(stressMove(isolated.model), 12);
    expect(m.afterAt).toBeGreaterThan(m.beforeAt);
    for (const x of [m.stressAt, m.beforeAt, m.afterAt]) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
    }
    expect(m.beforeInside).toBe(m.stress >= timeout.before.distance);
  });

  it("orders the timeline as act, print, restore", () => {
    const release = JOBS_TEST_EVENT.releaseAt;
    const tl = timeline({
      play: "timeout",
      release,
      windowEnd: release + 60 * MIN,
      first: { kind: "clock", at: release - 5 * MIN },
      restore: { kind: "clock", at: release + 60 * MIN },
      manualRestore: false,
    });
    expect(tl.steps.map((s) => s.key)).toEqual(["act", "print", "restore"]);
    expect(tl.steps[0]!.time).toMatch(/ET$/);
    const manual = timeline({ play: "shield", release, windowEnd: release, first: { kind: "now" }, restore: null, manualRestore: true });
    expect(manual.steps[0]!.time).toBe("Now");
    expect(manual.steps[2]!.time).toBe("You decide");
  });

  it("says exactly what the button does and when", () => {
    const release = JOBS_TEST_EVENT.releaseAt;
    const s = actionSummary({
      play: "timeout",
      symbol: "SOL",
      ticket: timeout,
      target: 5,
      first: { kind: "clock", at: release - 5 * MIN },
      restore: { kind: "clock", at: release + 60 * MIN },
      manualRestore: false,
      shieldAmount: 0,
    });
    expect(s.text).toMatch(/^Cut SOL to 5x at .+ ET; restore at .+ ET\. About \$[\d.,]+ all in\.$/);
    expect(s.button).toBe("Arm Timeout");
    const now = actionSummary({ play: "timeout", symbol: "SOL", ticket: timeout, target: 5, first: { kind: "now" }, restore: null, manualRestore: true, shieldAmount: 0 });
    expect(now.text).toMatch(/now; you restore it yourself/);
    expect(now.button).toBe("Review the cut");
  });
});
