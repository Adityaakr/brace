import { describe, expect, it } from "vitest";
import { CALENDAR, calendarEvents, HISTORY_EVENTS } from "./calendar";
import { easternTime, isUsDst, MACRO_EVENTS, upcomingEvents } from "./slate";

const at = (id: string) => new Date(CALENDAR.find((e) => e.id === id)!.releaseAt).toISOString();

describe("US Eastern time", () => {
  it("switches on the second Sunday of March and the first Sunday of November", () => {
    expect(isUsDst(2026, 3, 7)).toBe(false);
    expect(isUsDst(2026, 3, 8)).toBe(true);
    expect(isUsDst(2026, 10, 31)).toBe(true);
    expect(isUsDst(2026, 11, 1)).toBe(false);
    expect(isUsDst(2027, 11, 6)).toBe(true); // 2027: first Sunday is Nov 7
    expect(isUsDst(2027, 11, 7)).toBe(false);
    expect(new Date(easternTime(2027, 6, 9, 14)).toISOString()).toBe("2027-06-09T18:00:00.000Z");
  });

  it("matches the times Kalshi and Phoenix's price spikes confirmed", () => {
    expect(at("jobs-2026-03-06")).toBe("2026-03-06T13:30:00.000Z");
    expect(at("cpi-2026-03-11")).toBe("2026-03-11T12:30:00.000Z");
    expect(at("jobs-2026-11-06")).toBe("2026-11-06T13:30:00.000Z");
    expect(at("cpi-2026-11-10")).toBe("2026-11-10T13:30:00.000Z");
    expect(at("fed-2026-01-28")).toBe("2026-01-28T19:00:00.000Z");
    expect(at("fed-2026-09-16")).toBe("2026-09-16T18:00:00.000Z");
    expect(at("jobs-2027-01-08")).toBe("2027-01-08T13:30:00.000Z");
    expect(at("cpi-2027-01-13")).toBe("2027-01-13T13:30:00.000Z");
    expect(at("fed-2027-01-27")).toBe("2027-01-27T19:00:00.000Z");
    expect(at("fed-2028-01-26")).toBe("2028-01-26T19:00:00.000Z");
  });
});

describe("calendar", () => {
  it("is sorted, unique, and covers 2026 history plus the live slate", () => {
    const ids = CALENDAR.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (let i = 1; i < CALENDAR.length; i++) expect(CALENDAR[i]!.releaseAt).toBeGreaterThanOrEqual(CALENDAR[i - 1]!.releaseAt);
    expect(CALENDAR.length).toBe(HISTORY_EVENTS.length + MACRO_EVENTS.length);
    expect(CALENDAR.filter((e) => e.kind === "jobs" && e.id.startsWith("jobs-2026")).length).toBe(12);
    expect(CALENDAR.filter((e) => e.kind === "fomc" && e.id.startsWith("fed-2026")).length).toBe(8);
  });

  it("titles name the month a release covers", () => {
    expect(CALENDAR.find((e) => e.id === "jobs-2026-01-09")!.title).toBe("US jobs report (December)");
    expect(CALENDAR.find((e) => e.id === "cpi-2027-01-13")!.title).toBe("US CPI (December)");
  });

  it("filters by range and kind, and adds earnings from markets", () => {
    const dec = calendarEvents({ from: Date.UTC(2026, 11, 1), to: Date.UTC(2026, 11, 31) });
    expect(dec.map((e) => e.id)).toEqual(["jobs-2026-12-04", "fed-2026-12-09", "cpi-2026-12-10"]);
    expect(calendarEvents({ kinds: ["gdp"] }).every((e) => e.kind === "gdp")).toBe(true);
    const withEarnings = calendarEvents({
      from: Date.UTC(2026, 11, 1),
      to: Date.UTC(2026, 11, 31),
      markets: [{ symbol: "AVGO", name: "Broadcom", assetClass: "equities", earningsDates: [{ date: "2026-12-09", time: "amc" }] }],
    });
    const avgo = withEarnings.find((e) => e.kind === "earnings")!;
    expect(new Date(avgo.releaseAt).toISOString()).toBe("2026-12-09T21:05:00.000Z");
  });

  it("the live slate keeps going after December 10", () => {
    expect(upcomingEvents(MACRO_EVENTS, Date.UTC(2026, 11, 11))[0]!.id).toBe("jobs-2027-01-08");
  });
});

describe("near-term slate", () => {
  it("keeps the next 21 days, and at least the next 3 events", async () => {
    const { nearTermEvents } = await import("./slate");
    const dec3 = Date.UTC(2026, 11, 3, 15);
    expect(nearTermEvents(MACRO_EVENTS, dec3).map((e) => e.id)).toEqual(["jobs-2026-12-04", "fed-2026-12-09", "cpi-2026-12-10"]);
    // Mid-December: nothing within 21 days, still the next three.
    expect(nearTermEvents(MACRO_EVENTS, Date.UTC(2026, 11, 11)).map((e) => e.id)).toEqual(["jobs-2027-01-08", "cpi-2027-01-13", "fed-2027-01-27"]);
    expect(nearTermEvents(MACRO_EVENTS, dec3).length).toBeLessThan(MACRO_EVENTS.length);
  });
});
