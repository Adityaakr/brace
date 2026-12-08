import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { byDay, fmtDay, LATER, LIVE, NEXT, STARTED } from "./changelog";

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const HASH = /^[0-9a-f]{7,12}$/;

/** True when the checkout has history (CI clones one commit deep). */
function hasHistory(): boolean {
  try {
    return Number(execFileSync("git", ["rev-list", "--count", "HEAD"], { encoding: "utf8" }).trim()) > 50;
  } catch {
    return false;
  }
}

describe("changelog", () => {
  it("dates every live line on or after the first commit, with a commit hash", () => {
    for (const it of LIVE) {
      expect(it.since, it.text).toMatch(YMD);
      expect(it.since >= STARTED, it.text).toBe(true);
      expect(it.commit, it.text).toMatch(HASH);
    }
  });

  it("gives every planned line a target date or after-judging", () => {
    for (const it of [...NEXT, ...LATER]) {
      expect(it.target === "after-judging" || YMD.test(it.target), it.text).toBe(true);
      if (it.commit) expect(it.commit).toMatch(HASH);
    }
  });

  it("never lists one thing as both live and planned", () => {
    const live = new Set(LIVE.map((x) => x.text));
    for (const it of [...NEXT, ...LATER]) expect(live.has(it.text), it.text).toBe(false);
  });

  it("groups by day, newest first, keeping order inside a day", () => {
    const days = byDay(LIVE);
    expect(days.map((d) => d.day)).toEqual([...new Set(LIVE.map((x) => x.since))].sort().reverse());
    expect(days.reduce((n, d) => n + d.items.length, 0)).toBe(LIVE.length);
    const firstDay = LIVE.filter((x) => x.since === days[0]!.day).map((x) => x.text);
    expect(days[0]!.items.map((x) => x.text)).toEqual(firstDay);
  });

  it("formats days without Intl", () => {
    expect(fmtDay("2026-12-05")).toBe("Dec 5");
    expect(fmtDay("2027-01-13")).toBe("Jan 13");
    expect(fmtDay("after-judging")).toBe("After judging");
  });

  it.skipIf(!hasHistory())("links only commits in the current branch history", () => {
    for (const hash of [...LIVE, ...NEXT, ...LATER].flatMap((x) => (x.commit ? [x.commit] : []))) {
      expect(() => execFileSync("git", ["merge-base", "--is-ancestor", hash, "HEAD"]), hash).not.toThrow();
    }
  });
});
