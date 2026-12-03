import { describe, expect, it } from "vitest";
import { allEvents, earningsEvents, eventMoves, eventWindow, MACRO_EVENTS, phase, upcomingEvents } from "./slate";
import { countdown, releaseTimes } from "./time";

const NOW = Date.UTC(2026, 11, 3, 14, 0); // Thu Dec 3, 9:00am ET

describe("slate", () => {
  it("has the week's verified releases at the right UTC instants", () => {
    const byId = Object.fromEntries(MACRO_EVENTS.map((e) => [e.id, e]));
    expect(new Date(byId["jobs-2026-12-04"].releaseAt).toISOString()).toBe("2026-12-04T13:30:00.000Z");
    expect(new Date(byId["fed-2026-12-09"].releaseAt).toISOString()).toBe("2026-12-09T19:00:00.000Z");
    expect(new Date(byId["cpi-2026-12-10"].releaseAt).toISOString()).toBe("2026-12-10T13:30:00.000Z");
  });

  it("shows times in ET, IST and UTC", () => {
    const t = releaseTimes(Date.UTC(2026, 11, 4, 13, 30));
    expect(t.et).toBe("Fri, Dec 4, 8:30 AM ET");
    expect(t.ist).toBe("Fri, Dec 4, 7:00 PM IST");
  });

  it("windows run 30 minutes before to 60 after, and phases follow", () => {
    const jobs = MACRO_EVENTS.find((e) => e.id === "jobs-2026-12-04")!;
    const w = eventWindow(jobs);
    expect(new Date(w.start).toISOString()).toBe("2026-12-04T13:00:00.000Z");
    expect(new Date(w.end).toISOString()).toBe("2026-12-04T14:30:00.000Z");
    expect(phase(jobs, NOW)).toBe("upcoming");
    expect(phase(jobs, w.start + 1)).toBe("live");
    expect(phase(jobs, w.end)).toBe("done");
    expect(upcomingEvents(MACRO_EVENTS, NOW).slice(0, 3).map((e) => e.id)).toEqual([
      "jobs-2026-12-04",
      "fed-2026-12-09",
      "cpi-2026-12-10",
    ]);
  });

  it("builds earnings rows from Phoenix metadata (AVGO Dec 9 after the close)", () => {
    const rows = earningsEvents(
      [
        { symbol: "AVGO", name: "Broadcom", assetClass: "equities", earningsDates: [{ date: "2026-12-09", time: "amc" }] },
        { symbol: "META", name: "Meta", assetClass: "equities", earningsDates: [{ date: "2027-01-27", time: "amc" }] },
      ],
      NOW,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "earnings-avgo-2026-12-09", kind: "earnings", symbol: "AVGO" });
    expect(new Date(rows[0].releaseAt).toISOString()).toBe("2026-12-09T21:05:00.000Z");
    const all = allEvents([{ symbol: "AVGO", name: "Broadcom", assetClass: "equities", earningsDates: [{ date: "2026-12-09", time: "amc" }] }], NOW);
    expect(all.map((e) => e.id).indexOf("earnings-avgo-2026-12-09")).toBeGreaterThan(all.map((e) => e.id).indexOf("fed-2026-12-09"));
  });

  it("earnings move only their own symbol; macro moves every class", () => {
    const [avgo] = earningsEvents([{ symbol: "AVGO", name: "Broadcom", assetClass: "equities", earningsDates: [{ date: "2026-12-09" }] }], NOW);
    expect(eventMoves(avgo, { symbol: "AVGO" }, "equities")).toBe(true);
    expect(eventMoves(avgo, { symbol: "NVDA" }, "equities")).toBe(false);
    expect(eventMoves(MACRO_EVENTS[1], { symbol: "SOL" }, "crypto")).toBe(true);
  });
});

describe("countdown", () => {
  it("formats days, hours, minutes", () => {
    expect(countdown(NOW + 2 * 86400_000 + 4 * 3600_000, NOW).label).toBe("2d 4h");
    expect(countdown(NOW + 3 * 3600_000 + 12 * 60_000, NOW).label).toBe("3h 12m");
    expect(countdown(NOW + 4 * 60_000 + 5_000, NOW).label).toBe("4m 05s");
    expect(countdown(NOW - 60_000, NOW).past).toBe(true);
    expect(countdown(NOW, NOW).label).toBe("now");
  });
});
