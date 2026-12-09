/**
 * Browser side of Brace's first-party stats (lib/stats/events.ts): queue
 * events and send them to /api/t in one small batch every few seconds, and
 * with `sendBeacon` when the page is hidden or closed. No cookies, no
 * third-party scripts; a random visitor id in localStorage (hashed on the
 * server) and a per-tab session id in sessionStorage.
 *
 * Sends nothing at all for automated browsers (`navigator.webdriver`), Do Not
 * Track or Global Privacy Control, and never on the server.
 */
import type { EventName } from "./events";

type Props = Record<string, string | number | boolean | null | undefined>;

interface Queued {
  n: EventName;
  t: number;
  p: string;
  r?: string;
  u?: { source?: string; medium?: string; campaign?: string };
  w?: string;
  x?: Props;
}

const FLUSH_MS = 4_000;
const MAX_QUEUE = 50;
const VID = "brace_vid";
const SID = "brace_sid";

let queue: Queued[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let listening = false;
let off: boolean | null = null;
let firstPage = true;

function randomId(): string {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function stored(storage: Storage | undefined, key: string): string | null {
  try {
    if (!storage) return null;
    let v = storage.getItem(key);
    if (!v) {
      v = randomId();
      storage.setItem(key, v);
    }
    return v;
  } catch {
    return null;
  }
}

/** True when this browser must not be tracked (or there is no browser). */
export function trackingOff(): boolean {
  if (off !== null) return off;
  if (typeof window === "undefined" || typeof navigator === "undefined") return true;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; doNotTrack?: string | null };
  off = !!nav.webdriver || nav.doNotTrack === "1" || nav.globalPrivacyControl === true;
  return off;
}

function utm(): Queued["u"] | undefined {
  try {
    const q = new URLSearchParams(window.location.search);
    const u = { source: q.get("utm_source") ?? undefined, medium: q.get("utm_medium") ?? undefined, campaign: q.get("utm_campaign") ?? undefined };
    return u.source || u.medium || u.campaign ? u : undefined;
  } catch {
    return undefined;
  }
}

function payload(): string | null {
  const v = stored(typeof localStorage === "undefined" ? undefined : localStorage, VID);
  if (!v || !queue.length) return null;
  const s = stored(typeof sessionStorage === "undefined" ? undefined : sessionStorage, SID);
  const e = queue.splice(0, 25);
  return JSON.stringify({ v, s, e });
}

/** Send what is queued now. `beacon` for page hide/unload, where fetch may be cut off. */
export function flush(beacon = false): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  while (queue.length) {
    const body = payload();
    if (!body) return;
    try {
      if (beacon && navigator.sendBeacon) navigator.sendBeacon("/api/t", new Blob([body], { type: "application/json" }));
      else void fetch("/api/t", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
    } catch {
      // Stats never break a page.
    }
  }
}

function listen(): void {
  if (listening) return;
  listening = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush(true);
  });
  window.addEventListener("pagehide", () => flush(true));
}

/** Queue one event. `wallet` only when a connected wallet made it. */
export function track(name: EventName, props?: Props, wallet?: string | null): void {
  if (trackingOff()) return;
  listen();
  const ev: Queued = { n: name, t: Date.now(), p: window.location.pathname };
  if (props) ev.x = props;
  if (wallet) ev.w = wallet;
  if (name === "pageview" && firstPage) {
    // The landing page view carries where the visit came from.
    firstPage = false;
    if (document.referrer) ev.r = document.referrer;
    const u = utm();
    if (u) ev.u = u;
  }
  if (queue.length >= MAX_QUEUE) queue.shift();
  queue.push(ev);
  timer ??= setTimeout(() => flush(false), FLUSH_MS);
}

/** Test hook. */
export function resetClientStats(): void {
  queue = [];
  if (timer) clearTimeout(timer);
  timer = null;
  off = null;
  firstPage = true;
}

export function queuedEvents(): readonly Queued[] {
  return queue;
}
