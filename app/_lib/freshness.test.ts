import { describe, expect, it } from "vitest";
import { HIDDEN_MAX_AGE_MS, HISTORY_MAX_AGE_MS, isCachedHistoryLoad, isEditing, isStale } from "./freshness";

describe("isStale", () => {
  const now = 1_000_000;
  it("treats an unknown read time as stale", () => {
    expect(isStale(undefined, now, HISTORY_MAX_AGE_MS)).toBe(true);
  });
  it("keeps data younger than the limit", () => {
    expect(isStale(now - HISTORY_MAX_AGE_MS + 1, now, HISTORY_MAX_AGE_MS)).toBe(false);
    expect(isStale(now, now, HISTORY_MAX_AGE_MS)).toBe(false);
  });
  it("refreshes data at or past the limit", () => {
    expect(isStale(now - HISTORY_MAX_AGE_MS, now, HISTORY_MAX_AGE_MS)).toBe(true);
    expect(isStale(now - 10 * 60_000, now, HIDDEN_MAX_AGE_MS)).toBe(true);
  });
  it("waits longer for a hidden tab than for a history return", () => {
    expect(HIDDEN_MAX_AGE_MS).toBeGreaterThan(HISTORY_MAX_AGE_MS);
  });
});

describe("isCachedHistoryLoad", () => {
  it("is true only for a Back/Forward document served from the HTTP cache", () => {
    expect(isCachedHistoryLoad({ type: "back_forward", transferSize: 0 })).toBe(true);
    expect(isCachedHistoryLoad({ type: "back_forward", transferSize: 48_000 })).toBe(false);
    expect(isCachedHistoryLoad({ type: "navigate", transferSize: 0 })).toBe(false);
    expect(isCachedHistoryLoad({ type: "reload", transferSize: 0 })).toBe(false);
    expect(isCachedHistoryLoad(undefined)).toBe(false);
  });
});

describe("isEditing", () => {
  it("is true while a form field has focus", () => {
    for (const tagName of ["INPUT", "textarea", "SELECT"]) expect(isEditing({ tagName })).toBe(true);
    expect(isEditing({ tagName: "DIV", isContentEditable: true })).toBe(true);
  });
  it("is false for anything else", () => {
    expect(isEditing({ tagName: "BODY" })).toBe(false);
    expect(isEditing({ tagName: "A", isContentEditable: false })).toBe(false);
    expect(isEditing(null)).toBe(false);
  });
});
