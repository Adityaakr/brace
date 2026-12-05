/**
 * Cost guards for Brace AI, per server instance: a per-client minute window,
 * a per-client day window, and an instance-wide daily cap so a burst from
 * many addresses still has a ceiling. Memory is bounded: past `maxKeys` a
 * map drops expired windows, then its oldest clients, never all of them.
 */
import { createHash } from "node:crypto";

export interface Verdict {
  ok: boolean;
  /** Seconds until the window that refused resets. */
  retryAfter: number;
  scope?: "minute" | "day" | "instance";
}

interface Window {
  n: number;
  reset: number;
}

export interface LimiterOptions {
  perMinute: number;
  perDay: number;
  dailyCap: number;
  now?: () => number;
  maxKeys?: number;
}

const MIN = 60_000;
const DAY = 86_400_000;

export function aiLimiter({ perMinute, perDay, dailyCap, now = Date.now, maxKeys = 20_000 }: LimiterOptions) {
  const minute = new Map<string, Window>();
  const day = new Map<string, Window>();
  let global: Window = { n: 0, reset: 0 };

  // Full: drop expired windows, then the oldest (Map keeps insertion order). Never clear the
  // whole table, or a flood of new addresses would reset every client's limits.
  const make = (m: Map<string, Window>, t: number) => {
    if (m.size < maxKeys) return;
    for (const [k, w] of m) if (t >= w.reset) m.delete(k);
    for (const k of m.keys()) {
      if (m.size < maxKeys * 0.9) break;
      m.delete(k);
    }
  };
  const peek = (m: Map<string, Window>, key: string, span: number, t: number): Window => {
    let w = m.get(key);
    if (!w || t >= w.reset) {
      if (w) m.delete(key);
      else make(m, t);
      w = { n: 0, reset: t + span };
      m.set(key, w);
    }
    return w;
  };

  return (key: string): Verdict => {
    const t = now();
    if (t >= global.reset) global = { n: 0, reset: t + DAY };
    const m = peek(minute, key, MIN, t);
    const d = peek(day, key, DAY, t);
    // Check every window before counting, so a refused question costs nothing.
    if (global.n >= dailyCap) return { ok: false, retryAfter: Math.ceil((global.reset - t) / 1000), scope: "instance" };
    if (d.n >= perDay) return { ok: false, retryAfter: Math.ceil((d.reset - t) / 1000), scope: "day" };
    if (m.n >= perMinute) return { ok: false, retryAfter: Math.ceil((m.reset - t) / 1000), scope: "minute" };
    m.n++;
    d.n++;
    global.n++;
    return { ok: true, retryAfter: 0 };
  };
}

/** A short, salted, one-way id for logs: never the address itself. */
export function hashKey(key: string, salt = process.env.BRACE_AI_LOG_SALT ?? "brace-ai"): string {
  return createHash("sha256").update(`${salt}:${key}`).digest("hex").slice(0, 12);
}

/** IPv6 text as 8 numbers (an embedded dotted IPv4 tail included), or null if it is not IPv6. */
function v6Groups(ip: string): number[] | null {
  let s = ip;
  const tail = /(?<=^|:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (tail) {
    const b = tail.slice(1).map(Number) as [number, number, number, number];
    if (b.some((x) => x > 255)) return null;
    s = `${s.slice(0, tail.index)}${((b[0] << 8) | b[1]).toString(16)}:${((b[2] << 8) | b[3]).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const parse = (x: string) => (x ? x.split(":").map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : Number.NaN)) : []);
  const a = parse(halves[0]!);
  const b = halves.length === 2 ? parse(halves[1]!) : [];
  const fill = 8 - a.length - b.length;
  if (halves.length === 1 ? a.length !== 8 : fill < 0) return null;
  const groups = [...a, ...Array<number>(Math.max(0, fill)).fill(0), ...b];
  return groups.some(Number.isNaN) ? null : groups;
}

/**
 * The client as Vercel reports it (first hop of x-forwarded-for otherwise). IPv6 clients are keyed
 * by their /64, the block one subscriber gets, so rotating addresses inside it does not reset limits.
 * An IPv4 client written as IPv6 (::ffff:203.0.113.7) is that IPv4 client; brackets, a zone and a
 * port are not part of the address.
 */
export function clientIp(headers: Headers): string {
  let ip = (headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0] ?? "").trim().toLowerCase();
  if (!ip) return "anon";
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(ip);
  if (bracketed) ip = bracketed[1]!;
  else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) ip = ip.replace(/:\d+$/, "");
  if (!ip.includes(":")) return ip;
  const g = v6Groups(ip.replace(/%.*$/, ""));
  if (!g) return ip;
  const hex = (xs: number[]) => xs.map((x) => x.toString(16)).join(":");
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return `${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`;
  // Loopback, unspecified, other all-zero-prefix and link-local (fe80::/10) addresses are keyed
  // whole, not as one shared block.
  if (g.slice(0, 4).every((x) => x === 0) || (g[0]! & 0xffc0) === 0xfe80) return hex(g);
  return `${hex(g.slice(0, 4))}::/64`;
}
