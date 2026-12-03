"use client";

import { useState } from "react";
import { useWallet } from "@/lib/wallet/store";
import { explorerTx } from "@/lib/trade/client";
import { executeCover, type CoverState } from "./useCover";
import { WalletMenu } from "./WalletMenu";
import s from "./ticket.module.css";

function usd(n: number) {
  return `$${n.toFixed(2)}`;
}

/**
 * Hedge / Floor execution: the venue legs brace-markets sized from live
 * depth, the jurisdiction gate's verdict, and the buy action (venue deep link
 * or wallet-signed transactions). Blocked users see the quote as information.
 */
export function CoverPanel({ cover, demo, authority }: { cover: CoverState & { refresh: () => void }; demo: boolean; authority: string }) {
  const wallet = useWallet();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string[] | null>(null);
  const [country, setCountry] = useState("");
  const [confirm, setConfirm] = useState(false);

  if (cover.loading) {
    return (
      <p className={`${s.pulse}`} role="status">
        <span className={s.spinner} aria-hidden="true" />
        Quoting live depth…
      </p>
    );
  }
  if (cover.error) {
    return (
      <div className="row wrap" role="alert">
        <span className={s.bad}>{cover.error}</span>
        <button className="btn btn-sm" type="button" onClick={cover.refresh}>
          Retry
        </button>
      </div>
    );
  }
  const t = cover.ticket;
  if (!t) {
    return (
      <div className="stack" style={{ "--gap": "6px" } as React.CSSProperties}>
        <p className="small muted">{cover.skipped ?? "No live quote for this event yet."}</p>
        {cover.venues.length ? (
          <p className="tiny faint">{cover.venues.map((v) => `${v.venue}: ${v.note}`).join(" · ")}</p>
        ) : null}
      </div>
    );
  }
  const g = cover.gate;
  const needsAttest = !!g && !g.allowed && !g.attestedCountry && g.mode !== "none";

  async function buy() {
    if (!cover.quoteRequest || !t || !wallet.address) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await executeCover({ quoteRequest: cover.quoteRequest, ticket: t, wallet: wallet.address });
      if (r.kind === "external") window.open(r.url, "_blank", "noopener,noreferrer");
      else setDone(r.signatures);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function attest() {
    setErr(null);
    const r = await fetch("/api/markets/attest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ country: country.trim().toUpperCase(), confirm: true }),
    });
    if (!r.ok) {
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      setErr(j.error ?? "Could not save that.");
      return;
    }
    cover.refresh();
  }

  return (
    <div className="stack" style={{ "--gap": "12px" } as React.CSSProperties}>
      <p className="small">{t.summary}</p>
      <ul className={s.legs}>
        {t.legs.map((l) => (
          <li key={l.marketTicker + l.side}>
            <span className={s.legDot} aria-hidden="true" />
            <span>
              {l.contracts.toLocaleString("en-US")} × {l.label}{" "}
              <span className="tiny faint">
                avg {Math.round(l.avgPrice * 100)}¢{l.contracts < l.wanted ? `, ${l.wanted - l.contracts} short of depth` : ""}
              </span>
            </span>
            <a className="tiny link" href={l.url} target="_blank" rel="noreferrer">
              {usd(l.cost)}
            </a>
          </li>
        ))}
      </ul>
      <p className="tiny faint">
        Pays up to {usd(t.maxPayout)} · implied odds {(t.impliedPayoutOdds * 100).toFixed(1)}% · quote valid until{" "}
        {new Date(t.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
      </p>
      {t.caveats.length ? (
        <ul className={s.caveats}>
          {t.caveats.map((c) => (
            <li key={c} className="tiny muted">
              {c}
            </li>
          ))}
        </ul>
      ) : null}

      {done ? (
        <p className={s.good} role="status">
          Bought.{" "}
          {done.map((sig) => (
            <a key={sig} className="link" href={explorerTx(sig)} target="_blank" rel="noreferrer">
              View transaction
            </a>
          ))}
        </p>
      ) : demo ? (
        <p className="small muted">Demo book: quotes are live, nothing to buy.</p>
      ) : g?.allowed ? (
        wallet.status === "connected" && wallet.address === authority ? (
          <button className="btn btn-primary" type="button" onClick={() => void buy()} disabled={busy || t.fill === "none"}>
            {busy ? "Working…" : g.mode === "external" ? `Buy on ${t.venue} (opens venue)` : `Buy for ${usd(t.cost)}`}
          </button>
        ) : (
          <WalletMenu label="Connect wallet to buy" />
        )
      ) : needsAttest ? (
        <form
          className="stack"
          style={{ "--gap": "8px" } as React.CSSProperties}
          onSubmit={(e) => {
            e.preventDefault();
            void attest();
          }}
        >
          <p className="small muted">{g?.reasons[0] ?? "Tell us where you live to see if you can buy this."}</p>
          <div className="row wrap">
            <input
              className="input"
              aria-label="Country of residence (two-letter code)"
              placeholder="Country, e.g. DE"
              maxLength={2}
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              style={{ width: 120 }}
            />
            <label className="tiny row" style={{ "--gap": "6px" } as React.CSSProperties}>
              <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /> I live there and am not a restricted person
            </label>
            <button className="btn btn-sm" type="submit" disabled={country.trim().length !== 2 || !confirm}>
              Check
            </button>
          </div>
        </form>
      ) : (
        <p className="small muted">Quote only: {g?.reasons[0] ?? "buying is not available in your region."}</p>
      )}
      {err ? (
        <p className={s.bad} role="alert">
          {err}
        </p>
      ) : null}
    </div>
  );
}
