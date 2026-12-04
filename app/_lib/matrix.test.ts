import { describe, expect, it } from "vitest";
import { fixtureView } from "./__fixtures__/book";
import { buildMatrix } from "./matrix";

describe("buildMatrix", () => {
  const { wallet, exposures } = fixtureView();
  const before = Date.UTC(2026, 11, 3, 12); // the day before the jobs report

  it("puts the riskiest position first and aligns cells with the upcoming events", () => {
    const { events, rows } = buildMatrix(wallet.positions, exposures, before);
    expect(events.map((x) => x.event.short)).toEqual(["Jobs", "Fed", "CPI"]);
    expect(rows[0]!.p.market).toBe("SOL");
    for (const r of rows) expect(r.cells).toHaveLength(events.length);
    const top = rows.map((r) => (r.worst >= 0 ? r.cells[r.worst]!.withEvent : -1));
    expect([...top].sort((a, b) => b - a)).toEqual(top);
  });

  it("marks each row's worst event", () => {
    const { rows } = buildMatrix(wallet.positions, exposures, before);
    for (const r of rows) {
      if (r.worst < 0) continue;
      const w = r.cells[r.worst]!.withEvent;
      for (const c of r.cells) if (c) expect(c.withEvent).toBeLessThanOrEqual(w);
    }
  });

  it("drops releases whose window is over and caps the columns", () => {
    const afterJobs = Date.UTC(2026, 11, 5);
    expect(buildMatrix(wallet.positions, exposures, afterJobs).events.map((x) => x.event.short)).toEqual(["Fed", "CPI"]);
    expect(buildMatrix(wallet.positions, exposures, before, 1).events).toHaveLength(1);
  });

  it("returns no columns once the slate has passed", () => {
    expect(buildMatrix(wallet.positions, exposures, Date.UTC(2027, 0, 1)).events).toHaveLength(0);
  });
});
