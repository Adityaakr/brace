import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { base58, decodeGtiTraderKeys, discoverActiveAuthorities, GTI_HEADER_DISC, PHOENIX_PROGRAM } from "./discovery";
import { newIoStats } from "./io";

const fixture = (name: string) => fileURLToPath(new URL(`./__fixtures__/${name}`, import.meta.url));
const gti = new Uint8Array(Buffer.from(readFileSync(fixture("gti.b64"), "utf8"), "base64"));

describe("base58", () => {
  it("encodes leading zeros and known keys", () => {
    expect(base58(new Uint8Array(32))).toBe("11111111111111111111111111111111");
    expect(base58(new Uint8Array([0, 0, 1]))).toBe("112");
  });
});

describe("decodeGtiTraderKeys", () => {
  it("walks the recorded mainnet GTI in key order (167 traders)", () => {
    const keys = decodeGtiTraderKeys([gti]).map(base58);
    expect(keys).toHaveLength(167);
    // Cross-checked against @ellipsis-labs/rise decodeGlobalTraderIndex on the same bytes.
    expect(keys[0]).toBe("6SN4TRAWKvteiMTMXxkQjq5rXMpKnfvwPvA5j6mrABZ");
    expect(new Set(keys).size).toBe(167);
  });

  it("rejects a buffer with the wrong discriminant", () => {
    const bad = gti.slice();
    bad[0] = (bad[0] as number) ^ 0xff;
    expect(() => decodeGtiTraderKeys([bad])).toThrow(/discriminant/);
  });

  it("rejects a truncated header", () => {
    expect(() => decodeGtiTraderKeys([GTI_HEADER_DISC])).toThrow(/96 bytes/);
  });
});

describe("discoverActiveAuthorities", () => {
  it("resolves owners with one GTI read plus one sliced read per 100 traders", async () => {
    const traderCount = decodeGtiTraderKeys([gti]).length;
    const owner = (i: number) => Buffer.from(new Uint8Array(32).fill(i % 7 + 1)).toString("base64");
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (url.endsWith("/v1/view/exchange/keys")) {
        return new Response(JSON.stringify({ globalTraderIndex: ["GTI"] }));
      }
      const body = JSON.parse(String(init?.body));
      const [addrs, cfg] = body.params as [string[], { dataSlice?: unknown }];
      if (!cfg.dataSlice) {
        return new Response(
          JSON.stringify({
            result: { context: { slot: 42 }, value: [{ owner: PHOENIX_PROGRAM, data: [Buffer.from(gti).toString("base64"), "base64"] }] },
          }),
        );
      }
      return new Response(
        JSON.stringify({ result: { value: addrs.map((_, i) => ({ owner: PHOENIX_PROGRAM, data: [owner(i), "base64"] })) } }),
      );
    }) as typeof fetch;
    const stats = newIoStats();
    const res = await discoverActiveAuthorities({ fetchImpl, stats, rpcUrl: "https://rpc.test" });
    expect(res.traderAccounts).toBe(traderCount);
    expect(res.authorities).toHaveLength(7); // owners de-duplicated
    expect(res.slot).toBe(42);
    expect(stats.calls).toBe(1 + 1 + Math.ceil(traderCount / 100));
  });
});
