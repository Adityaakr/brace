"use client";

import { useEffect, useState } from "react";
import s from "./AlertOptIn.module.css";

interface Config {
  channels: { webpush: boolean; email: boolean; telegram: boolean };
  vapidPublicKey: string | null;
  leads: number[];
}

type Status = { tone: "ok" | "err" | "info"; text: string } | null;

const THRESHOLDS = [
  { v: 0.02, label: "2%+" },
  { v: 0.05, label: "5%+" },
  { v: 0.1, label: "10%+" },
];

/** Saved on this device only, so the card can show "on" and offer "stop". */
const LS = (wallet: string) => `brace:alerts:${wallet}`;
interface Saved {
  channel: string;
  unsubscribeUrl: string;
}

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * Opt-in pre-event alerts for one wallet: "your SOL long has 9% liq odds into
 * CPI in 60 min". Nothing is stored until the user picks a channel; the
 * server keeps only that channel's address and these preferences.
 */
export function AlertOptIn({ wallet }: { wallet: string }) {
  const [cfg, setCfg] = useState<Config | null>(null);
  const [leads, setLeads] = useState<number[]>([60]);
  const [minOdds, setMinOdds] = useState(0.02);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  // The card renders nothing until the config fetch resolves on the client,
  // so reading browser-only state in initializers cannot cause a hydration mismatch.
  const [saved, setSaved] = useState<Saved[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      return JSON.parse(localStorage.getItem(LS(wallet)) ?? "[]") as Saved[];
    } catch {
      return [];
    }
  });
  const [pushSupported] = useState(
    () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window,
  );

  useEffect(() => {
    let live = true;
    fetch("/api/alerts/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((c: Config | null) => live && setCfg(c))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [wallet]);

  if (!cfg || (!cfg.channels.webpush && !cfg.channels.email && !cfg.channels.telegram)) return null;

  const remember = (entry: Saved) => {
    const next = [...saved.filter((x) => x.channel !== entry.channel), entry];
    setSaved(next);
    localStorage.setItem(LS(wallet), JSON.stringify(next));
  };

  async function send(body: Record<string, unknown>) {
    const res = await fetch("/api/alerts/subscribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet, leads, minOdds, ...body }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? "Could not save the alert.");
    return data as { id: string; unsubscribeUrl: string; next: { kind: string; url?: string } };
  }

  async function onPush() {
    if (!cfg?.vapidPublicKey) return;
    setBusy(true);
    setStatus(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error("Notifications are blocked for this site. Allow them in your browser settings.");
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(cfg.vapidPublicKey) }));
      const r = await send({ channel: "webpush", push: sub.toJSON() });
      remember({ channel: "webpush", unsubscribeUrl: r.unsubscribeUrl });
      setStatus({ tone: "ok", text: "Browser alerts on. We'll ping this device before each release." });
    } catch (err) {
      setStatus({ tone: "err", text: err instanceof Error ? err.message : "Could not turn on notifications." });
    } finally {
      setBusy(false);
    }
  }

  async function onEmail(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      const r = await send({ channel: "email", email });
      remember({ channel: "email", unsubscribeUrl: r.unsubscribeUrl });
      setStatus({ tone: "ok", text: `Check ${email} and click the link to confirm.` });
    } catch (err) {
      setStatus({ tone: "err", text: err instanceof Error ? err.message : "Could not save the alert." });
    } finally {
      setBusy(false);
    }
  }

  async function onTelegram() {
    setBusy(true);
    setStatus(null);
    try {
      const r = await send({ channel: "telegram" });
      remember({ channel: "telegram", unsubscribeUrl: r.unsubscribeUrl });
      if (r.next.url) window.open(r.next.url, "_blank", "noopener");
      setStatus({ tone: "info", text: "Tap Start in Telegram to finish." });
    } catch (err) {
      setStatus({ tone: "err", text: err instanceof Error ? err.message : "Could not set up Telegram." });
    } finally {
      setBusy(false);
    }
  }

  async function stopAll() {
    setBusy(true);
    await Promise.all(saved.map((x) => fetch(x.unsubscribeUrl, { method: "POST" }).catch(() => {})));
    const reg = await navigator.serviceWorker?.getRegistration("/sw.js").catch(() => undefined);
    await (await reg?.pushManager.getSubscription())?.unsubscribe().catch(() => {});
    localStorage.removeItem(LS(wallet));
    setSaved([]);
    setBusy(false);
    setStatus({ tone: "info", text: "Alerts stopped and deleted." });
  }

  const toggle = (l: number) => setLeads((cur) => (cur.includes(l) ? (cur.length > 1 ? cur.filter((x) => x !== l) : cur) : [...cur, l].sort((a, b) => b - a)));

  return (
    <div className={s.card}>
      <div className="stack" style={{ "--gap": "4px" } as React.CSSProperties}>
        <span className="eyebrow">Alerts{saved.length ? " · on" : ""}</span>
        <h2 className="h2">Ping me before the print</h2>
        <p className="muted small">
          A heads-up before each jobs, Fed and CPI release when one of this wallet&apos;s positions carries liq odds above your line, with a link
          straight to its ticket.
        </p>
      </div>
      <div className={s.row} role="group" aria-label="When">
        {(cfg.leads ?? [60, 15]).map((l) => (
          <button key={l} type="button" className={s.chip} aria-pressed={leads.includes(l)} onClick={() => toggle(l)}>
            {l >= 60 ? `${l / 60}h before` : `${l} min before`}
          </button>
        ))}
        <span className="tiny faint" style={{ marginLeft: 6 }}>
          when liq odds reach
        </span>
        {THRESHOLDS.map((t) => (
          <button key={t.v} type="button" className={s.chip} aria-pressed={minOdds === t.v} onClick={() => setMinOdds(t.v)}>
            {t.label}
          </button>
        ))}
      </div>
      <div className={s.channels}>
        {cfg.channels.webpush ? (
          <button type="button" className="btn btn-primary" disabled={busy || !pushSupported} onClick={onPush}>
            {pushSupported ? "Notify this device" : "Add to Home Screen for push"}
          </button>
        ) : null}
        {cfg.channels.telegram ? (
          <button type="button" className="btn" disabled={busy} onClick={onTelegram}>
            Telegram
          </button>
        ) : null}
        {cfg.channels.email ? (
          <form className={s.email} onSubmit={onEmail}>
            <input
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              placeholder="you@email.com"
              aria-label="Email for alerts"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button type="submit" className="btn" disabled={busy || !email}>
              Email me
            </button>
          </form>
        ) : null}
      </div>
      {status ? (
        <p className={s.status} data-tone={status.tone} role="status">
          {status.text}
        </p>
      ) : null}
      <p className="tiny faint">
        We store only the address you give us for this channel and the wallet to watch. Modeled odds, not advice.{" "}
        {saved.length ? (
          <button type="button" className="tiny" onClick={stopAll} disabled={busy} style={{ background: "none", border: 0, padding: 0, color: "inherit", textDecoration: "underline", cursor: "pointer" }}>
            Stop all alerts
          </button>
        ) : null}
      </p>
    </div>
  );
}
