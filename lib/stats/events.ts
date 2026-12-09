/**
 * First-party product events (table brace_events): page views and funnel
 * steps, sent by the browser in small batches to /api/t (lib/stats/client.ts).
 *
 * Privacy: no cookies, no IP addresses, no third-party trackers. The browser
 * keeps a random id in localStorage; the server stores only a keyed 16-hex
 * digest of it (USAGE_SALT), which counts returning visitors without
 * identifying anyone. Country is Vercel's coarse geo header; device is a
 * class (mobile, tablet, desktop) read from the user agent, which is not
 * kept. A wallet is stored only on events a connected wallet made. Bots,
 * automated browsers, Do Not Track and Global Privacy Control send nothing.
 * Raw events are kept for EVENT_RETENTION_DAYS (lib/stats/reconcile.ts prunes).
 */
import { createHmac } from "node:crypto";
import { statsDb, type Sql } from "./db";

export const EVENT_RETENTION_DAYS = 400;

/** What the browser may send. Anything else is dropped. */
export const EVENT_NAMES = [
  "pageview",
  "wallet_connect",
  "signin",
  "ticket_open",
  "order_simulated",
  "order_sim_failed",
  "order_signed",
  "order_confirmed",
  "order_failed",
  "world_quote",
  "world_buy",
  "ai_open",
  "alert_open",
  "error",
] as const;
export type EventName = (typeof EVENT_NAMES)[number];
const NAMES: ReadonlySet<string> = new Set(EVENT_NAMES);

/** Props an event may carry: short scalars, never free text a user typed. */
const PROP_KEYS: ReadonlySet<string> = new Set(["sig", "action", "kind", "market", "code", "play", "stage", "venue", "source", "route"]);
const MAX_BATCH = 25;
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|pingdom|uptime|monitor|curl|wget|python|axios|node-fetch|go-http/i;

export interface EventRow {
  at: Date;
  name: EventName;
  visitor: string | null;
  session: string | null;
  wallet: string | null;
  path: string | null;
  ref: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  device: string | null;
  country: string | null;
  props: string | null;
}

/** A keyed digest: counts distinct visitors without storing their id. */
export function visitorHash(kind: "v" | "s", id: string): string {
  return createHmac("sha256", process.env.USAGE_SALT || "brace-usage-v1")
    .update(`stats:${kind}:${id}`)
    .digest("hex")
    .slice(0, 16);
}

export function deviceOf(ua: string | null): "mobile" | "tablet" | "desktop" | "bot" {
  if (!ua || BOT.test(ua)) return "bot";
  if (/iPad|Tablet|Nexus (7|9|10)|SM-T\d/i.test(ua)) return "tablet";
  if (/Mobi|Android|iPhone|iPod/i.test(ua)) return "mobile";
  return "desktop";
}

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.length ? v.slice(0, max) : null);

/** A same-site path without its query or fragment; null for anything else. */
export function cleanPath(v: unknown): string | null {
  const s = str(v, 300);
  if (!s || !s.startsWith("/") || s.startsWith("//")) return null;
  return s.split(/[?#]/)[0]!.slice(0, 160);
}

/** A referrer reduced to its host; null when it is this site or not a URL. */
export function refHost(v: unknown, selfHosts: ReadonlySet<string>): string | null {
  const s = str(v, 500);
  if (!s) return null;
  try {
    const host = new URL(s).hostname.replace(/^www\./, "").toLowerCase();
    return !host || selfHosts.has(host) ? null : host.slice(0, 80);
  } catch {
    return null;
  }
}

const MAX_PROPS_CHARS = 400;

function cleanProps(v: unknown): string | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out: Record<string, string | number | boolean> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (!PROP_KEYS.has(k) || k in out) continue;
    let val: string | number | boolean;
    // Plain ASCII only: Postgres's ->> refuses \u0000 and lone surrogates, and the reports read these.
    if (typeof x === "string") val = x.replace(/[^\w .:/@#,+=-]/g, "").slice(0, 100);
    else if ((typeof x === "number" && Number.isFinite(x)) || typeof x === "boolean") val = x;
    else continue;
    // Whole keys only, so the stored text is always valid JSON (the reports cast it).
    if (JSON.stringify({ ...out, [k]: val }).length > MAX_PROPS_CHARS) break;
    out[k] = val;
  }
  const s = JSON.stringify(out);
  return s === "{}" ? null : s;
}

export interface BeaconContext {
  userAgent: string | null;
  country: string | null;
  /** Hosts that are this site, so internal navigation is not a referrer. */
  selfHosts: ReadonlySet<string>;
  now: number;
}

/**
 * An untrusted beacon body → rows, or an error string. Body:
 * `{ v: visitor id, s: session id, e: [{ n: name, t?: ms, p?: path, r?: referrer, u?: {source, medium, campaign}, w?: wallet, x?: props }] }`.
 * Events dated more than a day off the server clock are dated now.
 */
export function parseBeacon(body: unknown, ctx: BeaconContext): EventRow[] | string {
  if (!body || typeof body !== "object") return "expected a JSON object";
  const b = body as { v?: unknown; s?: unknown; e?: unknown };
  const device = deviceOf(ctx.userAgent);
  if (device === "bot") return [];
  const vid = str(b.v, 64);
  const sid = str(b.s, 64);
  if (!vid || !/^[A-Za-z0-9_-]{8,64}$/.test(vid)) return "v must be the visitor id";
  if (!Array.isArray(b.e)) return "e must be an array of events";
  const visitor = visitorHash("v", vid);
  const session = sid && /^[A-Za-z0-9_-]{8,64}$/.test(sid) ? visitorHash("s", sid) : null;
  const country = ctx.country && /^[A-Z]{2}$/.test(ctx.country) ? ctx.country : null;
  const rows: EventRow[] = [];
  for (const raw of b.e.slice(0, MAX_BATCH)) {
    if (!raw || typeof raw !== "object") continue;
    const e = raw as { n?: unknown; t?: unknown; p?: unknown; r?: unknown; u?: unknown; w?: unknown; x?: unknown };
    if (typeof e.n !== "string" || !NAMES.has(e.n)) continue;
    const t = typeof e.t === "number" && Math.abs(e.t - ctx.now) < 86_400_000 ? e.t : ctx.now;
    const u = e.u && typeof e.u === "object" ? (e.u as Record<string, unknown>) : {};
    const wallet = typeof e.w === "string" && ADDRESS.test(e.w) ? e.w : null;
    rows.push({
      at: new Date(t),
      name: e.n as EventName,
      visitor,
      session,
      wallet,
      path: cleanPath(e.p),
      ref: refHost(e.r, ctx.selfHosts),
      utm_source: str(u.source, 60)?.toLowerCase() ?? null,
      utm_medium: str(u.medium, 60)?.toLowerCase() ?? null,
      utm_campaign: str(u.campaign, 80)?.toLowerCase() ?? null,
      device,
      country,
      props: cleanProps(e.x),
    });
  }
  return rows;
}

/** Insert a batch in one statement. Returns rows written (0 with no database). */
export async function insertEvents(rows: EventRow[], db?: Sql | null): Promise<number> {
  if (!rows.length) return 0;
  const sql = db === undefined ? await statsDb() : db;
  if (!sql) return 0;
  await sql`INSERT INTO brace_events ${sql(
    rows as unknown as Record<string, unknown>[],
    "at",
    "name",
    "visitor",
    "session",
    "wallet",
    "path",
    "ref",
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "device",
    "country",
    "props",
  )}`;
  return rows.length;
}
