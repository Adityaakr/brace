import { describe, expect, it } from "vitest";
import { withinBudget } from "./data";

const later = <T,>(v: T, ms: number) => new Promise<T>((r) => setTimeout(() => r(v), ms));

describe("terminal first paint within a budget", () => {
  it("waits for the first read of a market: there is nothing older to show", async () => {
    expect(await withinBudget("x:A", later(1, 30), 5, 60_000)).toBe(1);
  });

  it("answers with the last snapshot when a fresh read is slow, and keeps the fresh one for next time", async () => {
    await withinBudget("x:B", Promise.resolve("old"), 5, 60_000);
    const slow = later("new", 60);
    expect(await withinBudget("x:B", slow, 10, 60_000)).toBe("old");
    await slow;
    await Promise.resolve();
    expect(await withinBudget("x:B", later("newer", 60), 10, 60_000)).toBe("new");
  });

  it("returns a fast fresh read, and ignores a snapshot that is too old", async () => {
    await withinBudget("x:C", Promise.resolve("old"), 5, 60_000);
    expect(await withinBudget("x:C", later("fresh", 1), 50, 60_000)).toBe("fresh");
    expect(await withinBudget("x:C", later("slow", 30), 5, 60_000, Date.now() + 120_000)).toBe("slow");
  });

  it("gives a first read the cold budget, then rejects so the terminal paints without it", async () => {
    await expect(withinBudget("x:D", later("late", 80), 5, 60_000, Date.now(), 20)).rejects.toThrow(/no answer within 20 ms/);
    // The late read still lands for the next view.
    await later(null, 100);
    expect(await withinBudget("x:D", later("next", 200), 5, 60_000, Date.now(), 20)).toBe("late");
  });
});
