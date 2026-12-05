"use client";

import { useCallback, useEffect, useState } from "react";
import { alertConfig, browserPush, CHANNEL_LABEL, loadSaved, pushSupported, refOf, storeSaved, type AlertConfig, type SavedRule } from "./device";
import s from "./AlertOptIn.module.css";

type Status = { tone: "ok" | "err" | "info"; text: string } | null;
type Basis = "window" | "hold";

export interface RuleView {
  id: string;
  channel: string;
  to: string;
  wallet: string;
  leads: number[];
  minOdds: number;
  basis: Basis;
  kinds: string[];
  events: string[];
  paused: boolean;
  confirmed: boolean;
  createdAt: number;
}

/** The release a rule was prefilled from ("Alert me before it"). */
export interface AlertEvent {
  id: string;
  title: string;
  short: string;
  at: number;
}

const LINES = [0.02, 0.05, 0.1];
const pct = (x: number) => `${+(x * 100).toFixed(1)}%`;
const leadLabel = (l: number) => (l >= 60 ? `${l / 60}h before` : `${l} min before`);
const BASIS: Record<Basis, { label: string; help: string }> = {
  window: { label: "In the window", help: "Odds of touching liquidation during the 90-minute window around the release." },
  hold: { label: "Holding through", help: "Odds from now until the window closes, if you hold the position unchanged." },
};

/**
 * Alert rules for one wallet: "message me 60 and 15 minutes before CPI when
 * my book's liq odds through the window pass 4%". A rule can watch every
 * high-impact release or only the one it was made from. The server keeps the
 * channel address and these settings; this device keeps each rule's id and
 * capability token, which is what lets it list, edit and delete them.
 */
export function AlertOptIn({ wallet, event = null, titles = {} }: { wallet: string; event?: AlertEvent | null; titles?: Record<string, string> }) {
  const [cfg, setCfg] = useState<AlertConfig | null>(null);
  const [leads, setLeads] = useState<number[]>(event ? [60, 15] : [60]);
  const [line, setLine] = useState(0.02);
  const [custom, setCustom] = useState("");
  const [basis, setBasis] = useState<Basis>("window");
  const [only, setOnly] = useState(Boolean(event));
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  // The card renders nothing until the config fetch resolves on the client,
  // so reading browser-only state in initializers cannot cause a hydration mismatch.
  const [saved, setSaved] = useState<SavedRule[]>(() => (typeof window === "undefined" ? [] : loadSaved(wallet)));
  const [canPush] = useState(pushSupported);

  useEffect(() => {
    let live = true;
    void alertConfig().then((c) => live && setCfg(c));
    return () => {
      live = false;
    };
  }, []);

  const save = useCallback(
    (next: SavedRule[]) => {
      setSaved(next);
      storeSaved(wallet, next);
    },
    [wallet],
  );

  if (!cfg || (!cfg.channels.webpush && !cfg.channels.email && !cfg.channels.telegram)) return null;

  const customLine = custom.trim() === "" ? null : Number(custom) / 100;
  const lineOk = customLine === null || (customLine >= 0.005 && customLine <= 0.5);
  const effectiveLine = customLine ?? line;

  async function send(body: Record<string, unknown>) {
    if (!lineOk) throw new Error("Pick a line between 0.5% and 50%.");
    const res = await fetch("/api/alerts/subscribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet, leads, minOdds: effectiveLine, basis, events: only && event ? [event.id] : [], ...body }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? "Could not save the rule.");
    return data as { id: string; unsubscribeUrl: string; next: { kind: string; url?: string } };
  }

  const remember = (entry: SavedRule) => save([...saved.filter((x) => x.unsubscribeUrl !== entry.unsubscribeUrl), entry]);

  async function run(kind: "webpush" | "email" | "telegram") {
    setBusy(true);
    setStatus(null);
    try {
      if (kind === "webpush") {
        const r = await send({ channel: "webpush", push: await browserPush(cfg!.vapidPublicKey!) });
        remember({ channel: "webpush", unsubscribeUrl: r.unsubscribeUrl });
        setStatus({ tone: "ok", text: "Rule saved. This browser hears from Brace when a position crosses your line." });
      } else if (kind === "email") {
        const r = await send({ channel: "email", email });
        remember({ channel: "email", unsubscribeUrl: r.unsubscribeUrl });
        setStatus({ tone: "ok", text: `Check ${email} and click the link to confirm.` });
      } else {
        const r = await send({ channel: "telegram" });
        remember({ channel: "telegram", unsubscribeUrl: r.unsubscribeUrl });
        if (r.next.url) window.open(r.next.url, "_blank", "noopener");
        setStatus({ tone: "info", text: "Tap Start in Telegram to finish." });
      }
    } catch (err) {
      setStatus({ tone: "err", text: err instanceof Error ? err.message : "Could not save the rule." });
    } finally {
      setBusy(false);
    }
  }

  const toggle = (l: number) => setLeads((cur) => (cur.includes(l) ? (cur.length > 1 ? cur.filter((x) => x !== l) : cur) : [...cur, l].sort((a, b) => b - a)));
  const ch = cfg.channels;

  return (
    <div className={s.card}>
      <div className="stack" style={{ "--gap": "4px" } as React.CSSProperties}>
        <span className="eyebrow">Alert rule{saved.length ? ` · ${saved.length} on this device` : ""}</span>
        <h2 className="h2">{event && only ? `Alert me before ${event.short}` : "Ping me before the print"}</h2>
        <p className="muted small">
          {event && only
            ? `A heads-up before ${event.title} when one of this wallet's positions carries liq odds past your line, with a link straight to its Neutralize ticket.`
            : "A heads-up before each high-impact release when one of this wallet's positions carries liq odds past your line, with a link straight to its Neutralize ticket."}
        </p>
      </div>

      {event ? (
        <div className={s.row} role="group" aria-label="Which releases">
          <button type="button" className={s.chip} aria-pressed={only} onClick={() => setOnly(true)}>
            Only {event.short}
          </button>
          <button type="button" className={s.chip} aria-pressed={!only} onClick={() => setOnly(false)}>
            Every high-impact release
          </button>
        </div>
      ) : null}

      <div className={s.row} role="group" aria-label="When">
        {(cfg.leads ?? [60, 15]).map((l) => (
          <button key={l} type="button" className={s.chip} aria-pressed={leads.includes(l)} onClick={() => toggle(l)}>
            {leadLabel(l)}
          </button>
        ))}
      </div>

      <div className={s.row} role="group" aria-label="Liq-odds line">
        <span className="tiny faint">when liq odds reach</span>
        {LINES.map((v) => (
          <button
            key={v}
            type="button"
            className={s.chip}
            aria-pressed={customLine === null && line === v}
            onClick={() => {
              setLine(v);
              setCustom("");
            }}
          >
            {pct(v)}+
          </button>
        ))}
        <label className={s.custom} data-invalid={lineOk ? undefined : ""}>
          <input
            type="number"
            inputMode="decimal"
            min={0.5}
            max={50}
            step={0.5}
            placeholder="Custom"
            aria-label="Custom liq-odds line, percent"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
          />
          <span aria-hidden="true">%</span>
        </label>
      </div>

      <fieldset className={s.basis}>
        <legend className="tiny faint">Measured</legend>
        <div className={s.row}>
          {(Object.keys(BASIS) as Basis[]).map((b) => (
            <button key={b} type="button" className={s.chip} aria-pressed={basis === b} onClick={() => setBasis(b)}>
              {BASIS[b].label}
            </button>
          ))}
        </div>
        <p className="tiny faint">{BASIS[basis].help}</p>
      </fieldset>

      <div className={s.channels}>
        {ch.webpush ? (
          <button type="button" className="btn btn-primary" disabled={busy || !canPush || !lineOk} onClick={() => run("webpush")}>
            {canPush ? "Notify this device" : "Add to Home Screen for push"}
          </button>
        ) : null}
        {ch.telegram ? (
          <button type="button" className="btn" disabled={busy || !lineOk} onClick={() => run("telegram")}>
            Telegram
          </button>
        ) : null}
        {ch.email ? (
          <form
            className={s.email}
            onSubmit={(e) => {
              e.preventDefault();
              void run("email");
            }}
          >
            <input type="email" inputMode="email" autoComplete="email" required placeholder="you@email.com" aria-label="Email for alerts" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button type="submit" className="btn" disabled={busy || !email || !lineOk}>
              Email me
            </button>
          </form>
        ) : null}
      </div>
      {status ? (
        <p className={s.status} data-tone={status.tone} role="status">
          {status.text}
        </p>
      ) : !lineOk ? (
        <p className={s.status} data-tone="err" role="status">
          Pick a line between 0.5% and 50%.
        </p>
      ) : null}

      {saved.length ? <RuleList saved={saved} onSaved={save} titles={{ ...titles, ...(event ? { [event.id]: event.short } : {}) }} /> : null}

      <p className="tiny faint">We store only the address you give us for each channel, the wallet to watch and the rule. Modeled odds, not advice.</p>
    </div>
  );
}

/** The rules this device made, read back from the server with their capability tokens. */
function RuleList({ saved, onSaved, titles }: { saved: SavedRule[]; onSaved: (s: SavedRule[]) => void; titles: Record<string, string> }) {
  const [rules, setRules] = useState<RuleView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const key = saved.map((x) => x.unsubscribeUrl).join("|");

  useEffect(() => {
    let live = true;
    const refs = saved.flatMap((x) => refOf(x) ?? []).map(({ id, token }) => ({ id, token }));
    fetch("/api/alerts/rules", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refs }) })
      .then(async (r) => {
        const data = (await r.json().catch(() => ({}))) as { rules?: RuleView[]; error?: string };
        if (!live) return;
        if (!r.ok || !data.rules) throw new Error(data.error ?? "Couldn't load your rules.");
        setRules(data.rules);
        // Forget rules the server no longer has (stopped from an email link, say).
        const have = new Set(data.rules.map((x) => x.id));
        const kept = saved.filter((x) => have.has(refOf(x)?.id ?? ""));
        if (kept.length !== saved.length) onSaved(kept);
      })
      .catch((e: unknown) => live && setErr(e instanceof Error ? e.message : "Couldn't load your rules."));
    return () => {
      live = false;
    };
    // `key` stands for `saved`; onSaved is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const tokenOf = (id: string) => saved.map(refOf).find((x) => x?.id === id)?.token ?? "";

  async function patch(rule: RuleView, p: Partial<Pick<RuleView, "paused" | "minOdds" | "leads" | "basis">>) {
    setBusy(rule.id);
    setErr(null);
    try {
      const res = await fetch("/api/alerts/rules", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: rule.id, token: tokenOf(rule.id), patch: p }),
      });
      const data = (await res.json().catch(() => ({}))) as { rule?: RuleView; error?: string };
      if (!res.ok || !data.rule) throw new Error(data.error ?? "Couldn't change that rule.");
      setRules((cur) => cur?.map((x) => (x.id === rule.id ? data.rule! : x)) ?? null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't change that rule.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(rule: RuleView) {
    setBusy(rule.id);
    const entry = saved.find((x) => refOf(x)?.id === rule.id);
    if (entry) await fetch(entry.unsubscribeUrl, { method: "POST" }).catch(() => {});
    onSaved(saved.filter((x) => x !== entry));
    setRules((cur) => cur?.filter((x) => x.id !== rule.id) ?? null);
    setBusy(null);
  }

  return (
    <section className={s.rules} aria-label="Your alert rules">
      <h3 className={s.rulesHead}>Your rules</h3>
      {err ? (
        <p className={s.status} data-tone="err" role="alert">
          {err}
        </p>
      ) : null}
      {!rules ? (
        <p className="tiny faint">Loading…</p>
      ) : (
        <ul className={s.ruleList}>
          {rules.map((r) => (
            <li key={r.id} className={s.rule} data-paused={r.paused ? "" : undefined}>
              <div className={s.ruleMain}>
                <strong className="small">
                  {r.events.length ? r.events.map((e) => titles[e] ?? e).join(", ") : "Every high-impact release"}
                </strong>
                <span className="tiny muted">
                  {r.leads.map(leadLabel).join(" and ")} · past <span className="num">{pct(r.minOdds)}</span> {r.basis === "hold" ? "holding through" : "in the window"}
                </span>
                <span className="tiny faint">
                  {CHANNEL_LABEL[r.channel] ?? r.channel} · {r.to}
                  {!r.confirmed && r.channel === "email" ? " · confirm from the email" : r.paused ? " · paused" : ""}
                </span>
              </div>
              <div className={s.ruleActions}>
                <select
                  aria-label="Line"
                  className={s.select}
                  value={LINES.includes(r.minOdds) ? String(r.minOdds) : "custom"}
                  disabled={busy === r.id}
                  onChange={(e) => {
                    if (e.target.value !== "custom") void patch(r, { minOdds: Number(e.target.value) });
                  }}
                >
                  {LINES.map((v) => (
                    <option key={v} value={v}>
                      {pct(v)}+
                    </option>
                  ))}
                  {!LINES.includes(r.minOdds) ? <option value="custom">{pct(r.minOdds)}+</option> : null}
                </select>
                <button type="button" className="btn btn-sm btn-ghost" disabled={busy === r.id} onClick={() => patch(r, { paused: !r.paused })}>
                  {r.paused ? "Resume" : "Pause"}
                </button>
                <button type="button" className="btn btn-sm btn-ghost" disabled={busy === r.id} onClick={() => remove(r)}>
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
