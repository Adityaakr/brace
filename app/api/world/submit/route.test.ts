import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * /api/world/submit's answers decide whether the ticket's buy button comes
 * back. Only refusals made before the relay may use "not sent" codes; any
 * error once Lander has the bytes must say "send-unknown" and carry the id.
 */
const land = vi.fn<(b64: string) => Promise<string>>();
const inspect = vi.fn(async () => ({ signature: "EXPECTED", missing: 1 }));
const allowed = { allowed: true, reasons: [] as string[] };
let gateResult = allowed;

vi.mock("@/lib/world/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/world/client")>()),
  world: () => ({ configured: true, down: false, land }),
}));
vi.mock("@/lib/world/land", async (orig) => ({
  ...(await orig<typeof import("@/lib/world/land")>()),
  inspectWorldSigned: (...a: unknown[]) => inspect(...(a as [])),
}));
vi.mock("@/lib/markets/geo", async (orig) => ({
  ...(await orig<typeof import("@/lib/markets/geo")>()),
  gate: () => gateResult,
}));

const { POST } = await import("./route");
const { WorldError } = await import("@/lib/world/client");
const { LandError } = await import("@/lib/world/land");

const body = { signed: "A".repeat(120), wallet: "So11111111111111111111111111111111111111112", token: "1.h.m" };
const call = async () => {
  const r = await POST(new NextRequest("http://localhost/api/world/submit", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
  return { status: r.status, json: (await r.json()) as { code?: string; expected?: string | null; signature?: string } };
};

beforeEach(() => {
  land.mockReset();
  inspect.mockClear();
  gateResult = allowed;
});

describe("POST /api/world/submit", () => {
  it("returns Lander's signature and the expected id", async () => {
    land.mockResolvedValue("SIG");
    expect(await call()).toEqual({ status: 200, json: { signature: "SIG", expected: "EXPECTED" } });
  });

  it("answers send-unknown with the id for any error once the relay started, a Lander 4xx included", async () => {
    land.mockRejectedValue(new WorldError("bad-request", "Lander: transaction rejected", 400));
    expect(await call()).toMatchObject({ status: 400, json: { code: "send-unknown", expected: "EXPECTED" } });
    land.mockRejectedValue(new Error("socket hang up"));
    expect(await call()).toMatchObject({ status: 502, json: { code: "send-unknown", expected: "EXPECTED" } });
  });

  it("uses not-sent codes only for refusals before the relay", async () => {
    inspect.mockRejectedValueOnce(new LandError("Your wallet's signature does not verify."));
    expect(await call()).toMatchObject({ status: 400, json: { code: "bad-signed" } });
    gateResult = { allowed: false, reasons: ["World is not available in your country."] };
    expect(await call()).toMatchObject({ status: 403, json: { code: "blocked" } });
    expect(land).not.toHaveBeenCalled();
  });
});
