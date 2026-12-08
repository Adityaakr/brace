import { describe, expect, it } from "vitest";

import { authorized, cronSecrets } from "./auth";

const S = "s3cret-s3cret-s3cret";

describe("authorized", () => {
  it("accepts the exact bearer token only", () => {
    expect(authorized(`Bearer ${S}`, [S])).toBe(true);
    expect(authorized(`bearer ${S}`, [undefined, S])).toBe(true);
    expect(authorized(`Bearer ${S}x`, [S])).toBe(false);
    expect(authorized(S, [S])).toBe(false);
    expect(authorized(null, [S])).toBe(false);
  });
  it("refuses when nothing (or something too short) is configured, unless allowed", () => {
    expect(authorized("Bearer x", [undefined])).toBe(false);
    expect(authorized("Bearer short", ["short"])).toBe(false);
    expect(authorized(null, [], true)).toBe(true);
  });
  it("lets the cron routes take either the Vercel cron secret or the scheduler's own", () => {
    const env = { CRON_SECRET: S, BRACE_SCHEDULER_SECRET: "sched-sched-sched-1" };
    expect(authorized(`Bearer ${S}`, cronSecrets(env))).toBe(true);
    expect(authorized("Bearer sched-sched-sched-1", cronSecrets(env))).toBe(true);
    expect(authorized("Bearer sched-sched-sched-1", cronSecrets({ CRON_SECRET: S }))).toBe(false);
  });
});
