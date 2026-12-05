"use client";

import { useEffect, useState } from "react";
import { fmtEt } from "../../_lib/format";
import { alertConfig, browserPush, CHANNEL_LABEL, loadSaved, pushSupported, refOf, type AlertConfig, type RuleRef } from "../alerts/device";
import a from "../alerts/AlertOptIn.module.css";
import type { CutDone } from "./restore";


type Saved = { url: string; restoreAt: number; due: boolean; how: string; pending?: string };

const done = (sig: string) => `brace:restore:${sig}`;

/**
 * Timeout v1's second tap. After the cut lands, pick where the one-tap restore
 * goes when the window closes: an alert channel this device already set up,
 * this browser, Telegram or email. The link opens a restore ticket prefilled
 * with the size that was cut and the slippage cap; the trader signs it.
 */
export function RestoreReminder({ cut }: { cut: CutDone }) {
  const [cfg, setCfg] = useState<AlertConfig | null>(null);
  const [rules] = useState<RuleRef[]>(() => loadSaved(cut.wallet).flatMap((r) => refOf(r) ?? []));
  const [saved, setSaved] = useState<Saved | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(done(cut.cutSignature)) ?? "null") as Saved | null;
    } catch {
      return null;
    }
  });
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void alertConfig().then((c) => live && setCfg(c));
    return () => {
      live = false;
    };
  }, []);

  async function register(channel: Record<string, unknown>, how: string) {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/timeout/remind", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...cut, channel }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        url?: string;
        restoreAt?: number;
        due?: boolean;
        next?: { kind: string; url?: string };
      };
      if (!res.ok || !data.url) throw new Error(data.error ?? "Could not save the reminder.");
      if (data.next?.kind === "open-telegram" && data.next.url) window.open(data.next.url, "_blank", "noopener");
      const s: Saved = {
        url: data.url,
        restoreAt: data.restoreAt ?? cut.restoreAt,
        due: Boolean(data.due),
        how,
        pending: data.next?.kind === "check-email" ? "Click the link in the email to confirm it." : data.next?.kind === "open-telegram" ? "Tap Start in Telegram to finish." : undefined,
      };
      setSaved(s);
      try {
        sessionStorage.setItem(done(cut.cutSignature), JSON.stringify(s));
      } catch {}
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save the reminder.");
    } finally {
      setBusy(false);
    }
  }

  const when = fmtEt(new Date(cut.restoreAt).toISOString());

  if (saved) {
    return (
      <div className={`card card-pad ${a.card}`} role="status" data-testid="restore-set">
        <span className="eyebrow">Timeout · restore</span>
        {saved.due ? (
          <p className="small">The {cut.eventShort} window has closed. Your restore ticket is ready.</p>
        ) : (
          <p className="small">
            Restore link set: we&apos;ll send it by {saved.how} at <span className="num">{when}</span> ET. Skip it and your position stays at the lower size.
          </p>
        )}
        {saved.pending ? <p className={a.status}>{saved.pending}</p> : null}
        <a className="btn btn-sm" href={saved.url}>
          {saved.due ? "Open your restore ticket" : "Restore ticket (keep this link)"}
        </a>
      </div>
    );
  }

  const ch = cfg?.channels;
  const canPush = Boolean(ch?.webpush && cfg?.vapidPublicKey && pushSupported());
  return (
    <div className={`card card-pad ${a.card}`} data-testid="restore-picker">
      <div className="stack" style={{ "--gap": "4px" } as React.CSSProperties}>
        <span className="eyebrow">Timeout · step 2 of 2</span>
        <h3 className="h3">Where should the one-tap restore go?</h3>
        <p className="small muted">
          Your cut is in. When the {cut.eventShort} window closes at <span className="num">{when}</span> ET, Brace sends a link that opens the restore
          ticket with the size and slippage cap filled in. You review and sign; nothing is sent for you.
        </p>
      </div>
      {!cfg ? (
        <p className={a.status}>Loading channels…</p>
      ) : !ch?.webpush && !ch?.email && !ch?.telegram && !rules.length ? (
        <p className={a.status}>Notifications are not set up on this deployment. Keep this link to restore when the window closes:</p>
      ) : (
        <div className={a.channels}>
          {rules.map((r) => (
            <button key={r.id} type="button" className="btn btn-primary" disabled={busy} onClick={() => register({ kind: "rule", id: r.id, token: r.token }, `your ${CHANNEL_LABEL[r.channel] ?? r.channel} alert channel`)}>
              Use my {CHANNEL_LABEL[r.channel] ?? r.channel} alerts
            </button>
          ))}
          {canPush ? (
            <button
              type="button"
              className={rules.length ? "btn" : "btn btn-primary"}
              disabled={busy}
              onClick={async () => {
                try {
                  await register({ kind: "webpush", push: await browserPush(cfg.vapidPublicKey!) }, "browser notification");
                } catch (e) {
                  setErr(e instanceof Error ? e.message : "Could not turn on notifications.");
                }
              }}
            >
              Notify this browser
            </button>
          ) : null}
          {ch?.telegram ? (
            <button type="button" className="btn" disabled={busy} onClick={() => register({ kind: "telegram" }, "Telegram")}>
              Telegram
            </button>
          ) : null}
          {ch?.email ? (
            <form
              className={a.email}
              onSubmit={(e) => {
                e.preventDefault();
                void register({ kind: "email", email }, "email");
              }}
            >
              <input type="email" inputMode="email" autoComplete="email" required placeholder="you@email.com" aria-label="Email for the restore link" value={email} onChange={(e) => setEmail(e.target.value)} />
              <button type="submit" className="btn" disabled={busy || !email}>
                Email me
              </button>
            </form>
          ) : null}
        </div>
      )}
      {err ? (
        <p className={a.status} data-tone="err" role="alert">
          {err}
        </p>
      ) : null}
    </div>
  );
}
