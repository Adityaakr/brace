import { describe, expect, it } from "vitest";
import { AttestConfigError } from "./attest";
import { errorResponse } from "./http-route";

describe("markets route errors", () => {
  it("says buying is off when the residence check is not configured, instead of a bare 500", async () => {
    const res = errorResponse(new AttestConfigError());
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; code: string };
    expect(body.code).toBe("not-configured");
    expect(body.error).toMatch(/Buying is switched off/);
  });

  it("keeps unknown errors generic", async () => {
    const res = errorResponse(new Error("boom"));
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe("Something went wrong.");
  });
});
