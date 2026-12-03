/**
 * Jurisdiction gate for buying event contracts.
 *
 * A user may buy on a venue only when ALL of these hold:
 *   1. the venue is live (not fixture / disabled / dormant / down),
 *   2. the request's IP country is known and not restricted by that venue,
 *   3. the user has attested a country of residence that is not restricted.
 * Anything else fails closed to "information only": quotes still show, the
 * buy button does not. Liq odds and timeouts are never gated.
 *
 * Sources (read 2026-12-03):
 *  - Kalshi Member Agreement, "Restricted Jurisdictions" (55 entries, India included).
 *  - World docs, /countries (US + 34; integrators must geo-block).
 *  - DFlow: US + 50 (moot: its prediction-market rail is dormant).
 */
import type { ExecutionMode, GateDecision, VenueId, VenueState } from "./types";

/** Countries under comprehensive US sanctions; blocked on every venue. */
export const SANCTIONED = new Set(["CU", "IR", "KP", "SY", "RU", "BY", "VE"]);

/** Kalshi Member Agreement restricted jurisdictions, ISO 3166-1 alpha-2. */
export const KALSHI_RESTRICTED = new Set([
  "AF", "DZ", "AO", "AU", "BY", "BE", "BO", "BG", "BF", "CM", "CA", "CF", "CI", "CU", "CD", "ET",
  "FR", "HT", "HU", "IN", "IR", "IQ", "IE", "IT", "KE", "LA", "LB", "LY", "ML", "MC", "MZ", "MM",
  "NA", "NZ", "NI", "NE", "KP", "CN", "PL", "PT", "RU", "SG", "SO", "SS", "SD", "CH", "SY", "TW",
  "TH", "UA", "AE", "GB", "VE", "YE", "ZW",
]);

/** World restricted countries (US and every listed jurisdiction). */
export const WORLD_RESTRICTED = new Set([
  "US", "UM", "AU", "BY", "BE", "BI", "CF", "CU", "CD", "ET", "FR", "DE", "IR", "IQ", "IT", "JP",
  "LB", "LY", "MM", "NL", "NI", "KP", "PL", "RU", "SG", "SO", "SS", "SD", "SY", "TW", "TH", "GB",
  "VE", "YE", "ZW",
  // US territories share the US restriction.
  "PR", "GU", "VI", "AS", "MP",
]);

/** DFlow (Kalshi tokens): US plus the Kalshi list. Kept for completeness; the venue is dormant. */
export const DFLOW_RESTRICTED = new Set(["US", "UM", "PR", "GU", "VI", "AS", "MP", ...KALSHI_RESTRICTED]);

const RESTRICTED: Record<VenueId, Set<string>> = {
  kalshi: KALSHI_RESTRICTED,
  world: WORLD_RESTRICTED,
  dflow: DFLOW_RESTRICTED,
};

export const VENUE_NAMES: Record<VenueId, string> = { kalshi: "Kalshi", world: "World", dflow: "DFlow" };

export function isRestricted(venue: VenueId, country: string): boolean {
  const c = country.toUpperCase();
  return SANCTIONED.has(c) || RESTRICTED[venue].has(c);
}

const COUNTRY_RE = /^[A-Z]{2}$/;

/** Normalise a two-letter country code; "XX", "T1" (Tor) and junk become null. */
export function normCountry(v: string | null | undefined): string | null {
  if (!v) return null;
  const c = v.trim().toUpperCase();
  if (!COUNTRY_RE.test(c) || c === "XX" || c === "ZZ") return null;
  return c;
}

/** The request's country from the platform's geo headers (Vercel, then Cloudflare). */
export function ipCountryFrom(headers: Pick<Headers, "get">): string | null {
  return normCountry(headers.get("x-vercel-ip-country") ?? headers.get("cf-ipcountry"));
}

export interface GateInput {
  venue: VenueId;
  venueState: VenueState;
  execution: ExecutionMode;
  ipCountry: string | null;
  attestedCountry: string | null;
}

export function gate(input: GateInput): GateDecision {
  const { venue, venueState, execution, ipCountry, attestedCountry } = input;
  const name = VENUE_NAMES[venue];
  const reasons: string[] = [];
  if (execution === "none") reasons.push(`${name} quotes are information only in Brace.`);
  if (venueState !== "live") {
    reasons.push(
      venueState === "dormant"
        ? `${name} is not serving prediction markets right now.`
        : venueState === "fixture"
          ? `${name} is running on recorded sample data (no API key yet).`
          : venueState === "down"
            ? `${name} is not answering right now.`
            : `${name} is not enabled.`,
    );
  }
  if (!ipCountry) reasons.push("We could not tell which country you are connecting from.");
  else if (isRestricted(venue, ipCountry)) reasons.push(`${name} is not available in ${countryName(ipCountry)}.`);
  if (!attestedCountry) reasons.push("Confirm your country of residence to see buy options.");
  else if (isRestricted(venue, attestedCountry))
    reasons.push(`${name} is not available to residents of ${countryName(attestedCountry)}.`);
  const allowed = reasons.length === 0;
  return { venue, allowed, mode: allowed ? execution : "none", ipCountry, attestedCountry, reasons };
}

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    return null;
  }
})();

export function countryName(code: string): string {
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
}
