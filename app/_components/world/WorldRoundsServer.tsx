import { cookies, headers } from "next/headers";
import { ATTEST_COOKIE, decodeAttestation } from "@/lib/markets/attest";
import { countryName, ipCountryFrom, isRestricted, normCountry } from "@/lib/markets/geo";
import { world } from "@/lib/world/client";
import type { UpDownBoard } from "@/lib/world/updown";
import { requestNow } from "../../_lib/time";
import { WorldRounds } from "./WorldRounds";

/** How long a page waits for World before the card reads the rounds itself in the browser. */
const WAIT_MS = 1_200;

/**
 * World's restricted-region decision for this request (IP country, then the
 * attested residence), per World's restricted-countries list. Null when the
 * visitor may trade. Server only.
 */
export async function worldRegionBlock(): Promise<string | null> {
  const [h, c] = await Promise.all([headers(), cookies()]);
  let ip = ipCountryFrom(h);
  if (!ip && process.env.VERCEL_ENV !== "production") ip = normCountry(process.env.BRACE_DEV_COUNTRY);
  const att = decodeAttestation(c.get(ATTEST_COOKIE)?.value)?.country ?? null;
  const hit = [ip, att].find((x): x is string => !!x && isRestricted("world", x));
  return hit ? `World isn't available in ${countryName(hit)}, so Brace shows its odds here but offers no World trades.` : null;
}

async function readBoard(asset: string, now: number): Promise<UpDownBoard | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      world().rounds(asset, now),
      new Promise<null>((r) => {
        timer = setTimeout(() => r(null), WAIT_MS);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The World card for an asset. Renders nothing when World is not configured
 * on this deployment (no key), so no page shows a dead venue.
 */
export async function WorldRoundsServer({ asset, compact }: { asset: string; compact?: boolean }) {
  if (!world().configured) return null;
  // Request time first: the card renders at request time, never into a prerendered shell.
  const now = await requestNow();
  const [board, restricted] = await Promise.all([readBoard(asset, now), worldRegionBlock()]);
  return <WorldRounds asset={asset} initial={board} restricted={restricted} compact={compact} />;
}
