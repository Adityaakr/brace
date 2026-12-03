import { describe, expect, it } from "vitest";

import { authorized } from "./auth";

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
});
