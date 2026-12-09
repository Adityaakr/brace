/**
 * Logging what Brace's relays saw confirmed (lib/stats/trades.ts). Called
 * after the response is sent (next/server `after`), so a trade never waits on,
 * or fails because of, the stats database.
 */
import { after } from "next/server";
import { fingerprint, messageOf, resolveInstructions, type LoadTables } from "@/lib/trade/server/guard";
import { readTradeTag, recordTradeQuietly, SIGNATURE_RE, TagError, type TradeDescriptor } from "./trades";

export interface RelayedPhoenix {
  /** The record tag the client sent back with the signed bytes. */
  tag: unknown;
  signature: string;
  signedBase64: string;
  /** The fingerprint the relay already checked against its build token, when it had one. */
  fingerprint: string | null;
  loadTables?: LoadTables;
  slot: number | null;
  now?: number;
}

/** Check the tag against the signed bytes and log the trade. Returns what was logged, or why not. */
export async function logRelayedPhoenix(o: RelayedPhoenix): Promise<{ logged: boolean; reason?: string; d?: TradeDescriptor }> {
  if (o.tag === undefined || o.tag === null) return { logged: false, reason: "no record tag" };
  if (!SIGNATURE_RE.test(o.signature)) return { logged: false, reason: "bad signature" };
  let tag;
  try {
    tag = readTradeTag(o.tag, o.now);
  } catch (e) {
    return { logged: false, reason: e instanceof TagError ? e.message : "bad tag" };
  }
  const m = messageOf(o.signedBase64);
  const payer = m.keys[0];
  if (!payer || payer !== tag.p) return { logged: false, reason: "tag is for another wallet" };
  let fp = o.fingerprint;
  if (!fp) {
    const tables = m.lookups.length && o.loadTables ? await o.loadTables(m.lookups.map((l) => l.table)) : new Map<string, string[]>();
    fp = fingerprint(payer, resolveInstructions(m, tables));
  }
  if (fp !== tag.f) return { logged: false, reason: "tag is for another transaction" };
  await recordTradeQuietly({
    signature: o.signature,
    at: new Date(o.now ?? Date.now()),
    wallet: payer,
    source: "relay",
    status: "confirmed",
    slot: o.slot,
    bound: tag.f,
    d: tag.d,
  });
  return { logged: true, d: tag.d };
}

/** Run `task` after the response (or now, outside a request), never throwing. */
export function afterResponse(task: () => Promise<unknown>): void {
  const run = () =>
    task().catch((err: unknown) => {
      console.error("[stats] after-response task failed", err instanceof Error ? err.message : err);
    });
  try {
    after(run);
  } catch {
    void run();
  }
}

/**
 * A World order Brace relayed to World's Lander, logged as `pending` (Lander
 * only sends; the reconcile job marks it confirmed or failed from chain). The
 * tag must be for this wallet and bound to the order message the order token
 * names (`<expiry>.<message hash>.<mac>`), which /submit has just verified.
 */
export async function logLandedWorld(o: { tag: unknown; signature: string; wallet: string; orderToken: string; now?: number }): Promise<{ logged: boolean; reason?: string }> {
  if (o.tag === undefined || o.tag === null) return { logged: false, reason: "no record tag" };
  if (!SIGNATURE_RE.test(o.signature)) return { logged: false, reason: "bad signature" };
  let tag;
  try {
    tag = readTradeTag(o.tag, o.now);
  } catch (e) {
    return { logged: false, reason: e instanceof TagError ? e.message : "bad tag" };
  }
  const hash = o.orderToken.split(".")[1];
  if (tag.p !== o.wallet || !hash || tag.f !== hash || tag.d.venue !== "world") return { logged: false, reason: "tag is for another order" };
  await recordTradeQuietly({
    signature: o.signature,
    at: new Date(o.now ?? Date.now()),
    wallet: o.wallet,
    source: "relay",
    status: "pending",
    bound: tag.f,
    d: tag.d,
  });
  return { logged: true };
}
