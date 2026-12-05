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

type Cover = CoverState & { refresh: () => void };

/**
 * Hedge / Floor buy state, shared by the quote details (in the ticket body)
 * and the buy button (on the action bar): the venue legs brace-markets sized
 * from live depth, the jurisdiction gate's verdict and the buy itself (a venue
 * deep link or wallet-signed transactions).
 */
export function useCoverBuy(cover: Cover) {
  const wallet = useWallet();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string[] | null>(null);
  const [country, setCountry] = useState("");
  const [confirm, setConfirm] = useState(false);
  const t = cover.ticket;
  const g = cover.gate;
  const needsAttest = !!t && !!g && !g.allowed && !g.attestedCountry && g.mode !== "none";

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

  return { wallet, busy, err, done, country, setCountry, confirm, setConfirm, needsAttest, buy, attest };
}

export type CoverBuy = ReturnType<typeof useCoverBuy>;

/** The live quote: each venue leg, what it pays, and the region check when one is needed. */
export function CoverDetails({ cover, buy }: { cover: Cover; buy: CoverBuy }) {
  if (cover.loading) {
    return (
      <p className={s.pulse} role="status">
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
        {cover.venues.length ? <p className="tiny faint">{cover.venues.map((v) => `${v.venue}: ${v.note}`).join(" · ")}</p> : null}
      </div>
    );
  }
  const g = cover.gate;
  return (
    <div className="stack" style={{ "--gap": "12px" } as React.CSSProperties}>
      <p className="small">{t.summary}</p>
      <ul className={s.quoteLegs}>
        {t.legs.map((l) => (
          <li key={l.marketTicker + l.side}>
            <span className="small">
              {l.contracts.toLocaleString("en-US")} × {l.label}{" "}
              <span className="tiny faint">
                avg {Math.round(l.avgPrice * 100)}¢{l.contracts < l.wanted ? `, ${l.wanted - l.contracts} short of depth` : ""}
              </span>
            </span>
            <a className="tiny link num" href={l.url} target="_blank" rel="noreferrer">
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
      {buy.needsAttest ? (
        <form
          className="stack"
          style={{ "--gap": "8px" } as React.CSSProperties}
          onSubmit={(e) => {
            e.preventDefault();
            void buy.attest();
          }}
        >
          <p className="small muted">{g?.reasons[0] ?? "Tell us where you live to see if you can buy this."}</p>
          <div className="row wrap">
            <input
              className="input"
              aria-label="Country of residence (two-letter code)"
              placeholder="Country, e.g. DE"
              maxLength={2}
              value={buy.country}
              onChange={(e) => buy.setCountry(e.target.value)}
              style={{ width: 120 }}
            />
            <label className="tiny row" style={{ "--gap": "6px" } as React.CSSProperties}>
              <input type="checkbox" checked={buy.confirm} onChange={(e) => buy.setConfirm(e.target.checked)} /> I live there and am not a restricted person
            </label>
            <button className="btn btn-sm" type="submit" disabled={buy.country.trim().length !== 2 || !buy.confirm}>
              Check
            </button>
          </div>
        </form>
      ) : null}
      {buy.done ? (
        <p className={s.good} role="status">
          Bought.{" "}
          {buy.done.map((sig) => (
            <a key={sig} className="link" href={explorerTx(sig)} target="_blank" rel="noreferrer">
              View transaction
            </a>
          ))}
        </p>
      ) : null}
      {buy.err ? (
        <p className={s.bad} role="alert">
          {buy.err}
        </p>
      ) : null}
    </div>
  );
}

/** The action bar's half: the buy button, or why there is none. */
export function CoverAction({ cover, buy, demo, authority, label }: { cover: Cover; buy: CoverBuy; demo: boolean; authority: string; label: string }) {
  const t = cover.ticket;
  const g = cover.gate;
  if (cover.loading) return <span className="small muted">Quoting live depth…</span>;
  if (!t) return <span className="small muted">{cover.error ? "No quote: retry above." : "No live quote to buy."}</span>;
  if (buy.done) return <span className={s.good}>Bought.</span>;
  if (demo) return <span className="small muted">Demo book: quotes are live, nothing to buy.</span>;
  if (buy.needsAttest) return <span className="small muted">Confirm your region above to buy.</span>;
  if (!g?.allowed) return <span className="small muted">Quote only: {g?.reasons[0] ?? "buying is not available in your region."}</span>;
  if (buy.wallet.status !== "connected" || buy.wallet.address !== authority) return <WalletMenu label="Connect wallet to buy" />;
  return (
    <button className="btn btn-primary" type="button" onClick={() => void buy.buy()} disabled={buy.busy || t.fill === "none"}>
      {buy.busy ? "Working…" : g.mode === "external" ? `Buy on ${t.venue} (opens venue)` : `${label} for ${usd(t.cost)}`}
    </button>
  );
}
