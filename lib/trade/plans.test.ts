import { describe, expect, it } from "vitest";
import { boundRestore, loadPlans, nextLeg, nextWake, planComplete, savePlans, triggerReady, updateLeg, type Plan } from "./plans";

const T = 1_000_000;

function plan(over: Partial<Plan> = {}): Plan {
  return {
    id: "p1",
    play: "timeout",
    authority: "W",
    symbol: "SOL",
    subaccountIndex: 1,
    positionSide: "long",
    eventId: "jobs",
    eventTitle: "Jobs",
    slippageBps: 50,
    createdAt: T,
    legs: [
      { id: "cut", kind: "cut", label: "Cut", trigger: { kind: "clock", at: T + 100 }, order: { side: "sell", size: 75, reduceOnly: true }, status: "armed" },
      {
        id: "restore",
        kind: "restore",
        label: "Restore",
        trigger: { kind: "clock", at: T + 1_000 },
        order: { side: "buy", size: 75, reduceOnly: false },
        status: "armed",
      },
    ],
    ...over,
  };
}

describe("triggerReady", () => {
  it("clock", () => {
    expect(triggerReady({ kind: "clock", at: 10 }, 9)).toMatchObject({ due: false, waiting: "clock", at: 10 });
    expect(triggerReady({ kind: "clock", at: 10 }, 10)).toEqual({ due: true });
    expect(triggerReady({ kind: "now" }, 0)).toEqual({ due: true });
  });

  it("outcome waits for the release, then for the outcome, and only fires on a match", () => {
    const t = { kind: "outcome" as const, eventId: "fed", outcome: "25 bp hike", at: 100 };
    expect(triggerReady(t, 50)).toMatchObject({ waiting: "clock" });
    expect(triggerReady(t, 150)).toMatchObject({ waiting: "outcome" });
    expect(triggerReady(t, 150, { outcomes: { fed: "25 bp hike" } })).toEqual({ due: true });
    const miss = triggerReady(t, 150, { outcomes: { fed: "hold" } });
    expect(miss.due).toBe(false);
    if (!miss.due) expect(miss.reason).toMatch(/hold/);
  });

  it("odds crosses a line in either direction", () => {
    const above = { kind: "odds" as const, marketId: "H50", label: "50 bp hike", direction: "above" as const, line: 0.15 };
    expect(triggerReady(above, 0)).toMatchObject({ waiting: "odds" });
    expect(triggerReady(above, 0, { probabilities: { H50: 0.1 } }).due).toBe(false);
    expect(triggerReady(above, 0, { probabilities: { H50: 0.15 } })).toEqual({ due: true });
    const below = { ...above, direction: "below" as const, line: 0.5 };
    expect(triggerReady(below, 0, { probabilities: { H50: 0.4 } })).toEqual({ due: true });
  });
});

describe("nextLeg", () => {
  it("runs legs strictly in order", () => {
    const p = plan();
    expect(nextLeg(p, T)).toMatchObject({ leg: { id: "cut" }, readiness: { due: false } });
    expect(nextLeg(p, T + 100)).toMatchObject({ leg: { id: "cut" }, readiness: { due: true } });
    // Restore's clock has passed but the cut has not run: still waits on the cut.
    const late = nextLeg(p, T + 5_000);
    expect(late?.leg.id).toBe("cut");
    const cut = updateLeg(p, "cut", { status: "done", doneAt: T + 101 });
    expect(nextLeg(cut, T + 500)).toMatchObject({ leg: { id: "restore" }, readiness: { due: false, waiting: "clock" } });
    expect(nextLeg(cut, T + 1_000)?.readiness.due).toBe(true);
    const all = updateLeg(cut, "restore", { status: "done" });
    expect(nextLeg(all, T)).toBeNull();
    expect(planComplete(all)).toBe(true);
  });

  it("a running leg blocks", () => {
    expect(nextLeg(updateLeg(plan(), "cut", { status: "running" }), T + 200)?.readiness).toMatchObject({ waiting: "previous-leg" });
  });

  it("a failed leg can be retried", () => {
    expect(nextLeg(updateLeg(plan(), "cut", { status: "failed" }), T + 200)?.readiness.due).toBe(true);
  });
});

describe("boundRestore", () => {
  it("never restores more than the cut removed", () => {
    const p = boundRestore(plan(), 40);
    expect(p.legs[1].order?.size).toBe(40);
    expect(boundRestore(plan(), 90).legs[1].order?.size).toBe(75);
  });
});

describe("nextWake", () => {
  it("is the earliest pending clock", () => {
    expect(nextWake([plan(), plan({ id: "p2", legs: plan().legs.map((l) => ({ ...l, trigger: { kind: "clock", at: T + 50 } })) })], T)).toBe(
      T + 50,
    );
    expect(nextWake([], T)).toBeNull();
  });
});

describe("persistence", () => {
  it("round-trips and ignores garbage", () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    savePlans([plan()], storage);
    expect(loadPlans(storage)).toHaveLength(1);
    mem.set("brace.plans.v1", "{not json");
    expect(loadPlans(storage)).toEqual([]);
    mem.set("brace.plans.v1", JSON.stringify([{ nope: 1 }, plan()]));
    expect(loadPlans(storage)).toHaveLength(1);
  });
});
