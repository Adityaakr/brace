import { describe, expect, it } from "vitest";
import { decodeAttestation, encodeAttestation } from "./attest";
import { gate, ipCountryFrom, isRestricted, KALSHI_RESTRICTED, normCountry, WORLD_RESTRICTED } from "./geo";

const live = { venueState: "live" as const, execution: "external" as const };

describe("restricted lists", () => {
  it("Kalshi's member agreement lists 55 jurisdictions including India", () => {
    expect(KALSHI_RESTRICTED.size).toBe(55);
    expect(isRestricted("kalshi", "IN")).toBe(true);
    expect(isRestricted("kalshi", "US")).toBe(false);
  });
  it("World blocks the US and its territories but not India", () => {
    expect(isRestricted("world", "US")).toBe(true);
    expect(isRestricted("world", "PR")).toBe(true);
    expect(isRestricted("world", "IN")).toBe(false);
    expect(WORLD_RESTRICTED.has("GB")).toBe(true);
  });
  it("sanctioned countries are blocked everywhere", () => {
    for (const v of ["kalshi", "world", "dflow"] as const) expect(isRestricted(v, "IR")).toBe(true);
  });
});

describe("gate", () => {
  it("allows only when venue live, IP and attested residence are both allowed", () => {
    const g = gate({ venue: "kalshi", ...live, ipCountry: "US", attestedCountry: "US" });
    expect(g).toMatchObject({ allowed: true, mode: "external", reasons: [] });
  });
  it("blocks India on Kalshi with a reason the UI can show", () => {
    const g = gate({ venue: "kalshi", ...live, ipCountry: "IN", attestedCountry: "IN" });
    expect(g.allowed).toBe(false);
    expect(g.mode).toBe("none");
    expect(g.reasons.join(" ")).toMatch(/not available in India/);
  });
  it("blocks a VPN user whose attested residence is restricted", () => {
    const g = gate({ venue: "kalshi", ...live, ipCountry: "US", attestedCountry: "IN" });
    expect(g.allowed).toBe(false);
    expect(g.reasons.join(" ")).toMatch(/residents of India/);
  });
  it("fails closed without geo or attestation", () => {
    expect(gate({ venue: "kalshi", ...live, ipCountry: null, attestedCountry: "US" }).allowed).toBe(false);
    expect(gate({ venue: "kalshi", ...live, ipCountry: "US", attestedCountry: null }).allowed).toBe(false);
  });
  it("never allows buying on a fixture, dormant or information-only venue", () => {
    expect(gate({ venue: "world", venueState: "fixture", execution: "none", ipCountry: "IN", attestedCountry: "IN" }).allowed).toBe(false);
    expect(gate({ venue: "dflow", venueState: "dormant", execution: "none", ipCountry: "IN", attestedCountry: "IN" }).allowed).toBe(false);
    expect(gate({ venue: "world", venueState: "live", execution: "in-app", ipCountry: "IN", attestedCountry: "IN" }).allowed).toBe(true);
  });
});

describe("country parsing", () => {
  it("normalises codes and rejects junk", () => {
    expect(normCountry(" in ")).toBe("IN");
    expect(normCountry("XX")).toBeNull();
    expect(normCountry("T1")).toBeNull();
    expect(normCountry("India")).toBeNull();
  });
  it("reads Vercel then Cloudflare headers", () => {
    expect(ipCountryFrom(new Headers({ "x-vercel-ip-country": "DE" }))).toBe("DE");
    expect(ipCountryFrom(new Headers({ "cf-ipcountry": "IN" }))).toBe("IN");
    expect(ipCountryFrom(new Headers())).toBeNull();
  });
});

describe("attestation cookie", () => {
  const now = Date.UTC(2026, 11, 3);
  it("round-trips and stores only country + time", () => {
    const tok = encodeAttestation({ country: "DE", at: now });
    expect(decodeAttestation(tok, now + 1000)).toEqual({ country: "DE", at: now });
    const payload = JSON.parse(Buffer.from(tok.split(".")[0], "base64url").toString());
    expect(Object.keys(payload).sort()).toEqual(["c", "t", "v"]);
  });
  it("rejects tampering, junk and expiry", () => {
    const tok = encodeAttestation({ country: "DE", at: now });
    const forged = Buffer.from(JSON.stringify({ c: "US", t: now, v: 1 })).toString("base64url") + "." + tok.split(".")[1];
    expect(decodeAttestation(forged, now)).toBeNull();
    expect(decodeAttestation("garbage", now)).toBeNull();
    expect(decodeAttestation(undefined, now)).toBeNull();
    expect(decodeAttestation(tok, now + 31 * 86_400_000)).toBeNull();
  });
});
