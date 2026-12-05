"use client";

/**
 * What this device knows about alert channels: the deployment's channel
 * config, the alert rules it created (their id and capability token, kept in
 * localStorage), and the browser push subscription. Shared by the alert rules
 * card and the Timeout restore picker.
 */

export interface AlertConfig {
  channels: { webpush: boolean; email: boolean; telegram: boolean };
  vapidPublicKey: string | null;
  leads: number[];
}

/** One rule this device made. `unsubscribeUrl` carries the id and its capability token. */
export interface SavedRule {
  channel: string;
  unsubscribeUrl: string;
}

export interface RuleRef {
  id: string;
  token: string;
  channel: string;
}

export const rulesKey = (wallet: string) => `brace:alerts:${wallet}`;

export function loadSaved(wallet: string): SavedRule[] {
  try {
    const v = JSON.parse(localStorage.getItem(rulesKey(wallet)) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as SavedRule[]).filter((x) => typeof x?.unsubscribeUrl === "string") : [];
  } catch {
    return [];
  }
}

export function storeSaved(wallet: string, rules: SavedRule[]) {
  try {
    if (rules.length) localStorage.setItem(rulesKey(wallet), JSON.stringify(rules));
    else localStorage.removeItem(rulesKey(wallet));
  } catch {
    /* private mode: rules still work, this device just won't list them */
  }
}

/** The id and token inside a saved rule's unsubscribe link. */
export function refOf(r: SavedRule): RuleRef | null {
  try {
    const u = new URL(r.unsubscribeUrl, "https://x.invalid");
    const id = u.searchParams.get("id");
    const token = u.searchParams.get("t");
    return id && token ? { id, token, channel: r.channel } : null;
  } catch {
    return null;
  }
}

let configOnce: Promise<AlertConfig | null> | null = null;
export function alertConfig(): Promise<AlertConfig | null> {
  configOnce ??= fetch("/api/alerts/config")
    .then((r) => (r.ok ? (r.json() as Promise<AlertConfig>) : null))
    .catch(() => null);
  return configOnce;
}

export const pushSupported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Ask for notification permission and return this browser's push subscription (reused if one exists). */
export async function browserPush(vapidPublicKey: string): Promise<PushSubscriptionJSON> {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Notifications are blocked for this site. Allow them in your browser settings.");
  const reg = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(vapidPublicKey) }));
  return sub.toJSON();
}

export const CHANNEL_LABEL: Record<string, string> = { webpush: "browser", email: "email", telegram: "Telegram" };
