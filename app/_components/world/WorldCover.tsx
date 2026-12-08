"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useWallet } from "@/lib/wallet/store";
import { payLine, usd } from "@/lib/world/hedge";
import type { WorldCoverQuote } from "@/lib/world/types";
import { fmtProb } from "../../_lib/format";
import { SourceBadge } from "../SourceBadge";
import { WalletMenu } from "../trade/WalletMenu";
import { Eligibility } from "./Eligibility";
import s from "../trade/ticket.module.css";
import w from "./cover.module.css";
import { signAgain, useWorldBuy, useWorldCover, type WorldCoverArgs } from "./useWorldCover";

/**
 * World Hedge / Floor on a ticket: the live quote in money ("Pay $0.55 to
 * get $25 back if the Fed's decision is “50+ bps increase”"), its max size and
 * age, the bracket picker, and the buy: sign in the wallet, land through
 * World's Lander, confirm, link Solscan. Split like CoverPanel into details
 * (ticket body) and action (the action bar) sharing one state.
 */
export function useWorldCoverPanel(args: WorldCoverArgs | null, onFilled?: () => void) {
  const cover = useWorldCover(args);
  const buy = useWorldBuy(args, cover.market, onFilled);
  const wallet = useWallet();
  // Where-you-live is asked only once the trader presses buy, and only when World needs it.
  const [asking, setAsking] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const onAttested = () => {
    setAsking(false);
    cover.refresh();
  };
  const q = cover.result?.state === "ok" ? cover.result : null;
  return { args, cover, buy, wallet, q, asking, setAsking, onAttested, viewing, setViewing };
}

/** The market's full view (book, fills, rules, ticket, Brace AI), on demand. */
const MarketDialog = dynamic(() => import("./market/WorldMarketDialog"), { ssr: false });

export type WorldCoverPanel = ReturnType<typeof useWorldCoverPanel>;

const STEP: Record<string, string> = {
  ordering: "Asking World for the order…",
  signing: "Sign in your wallet…",
  sending: "Sending through World's Lander…",
  confirming: "Confirming on Solana…",
};

/** The quote, its bracket picker and the buy's progress: the ticket body for World Hedge and Floor. */
export function WorldCoverDetails({ p }: { p: WorldCoverPanel }) {
  const { cover, q, buy } = p;
  const kind = p.args?.kind ?? "hedge";
  if (cover.loading && !cover.result) {
    return (
      <p className={s.pulse} role="status">
        <span className={s.spinner} aria-hidden="true" />
        Quoting World…
      </p>
    );
  }
  const r = cover.result;
  return (
    <div className="stack" style={{ "--gap": "10px" } as React.CSSProperties} data-testid="world-cover">
      <p className="tiny faint">
        <SourceBadge source="world" label="World" /> {kind === "hedge" ? "event market" : kind === "updown" ? "Up/Down round" : "hourly Up/Down round"}, settled on Solana in your own wallet
      </p>
      {cover.error && !r ? (
        <div className="row wrap" role="alert">
          <span className={s.bad}>{cover.error}</span>
          <button className="btn btn-sm" type="button" onClick={cover.refresh}>
            Retry
          </button>
        </div>
      ) : null}
      {r && r.state !== "ok" ? (
        <div className="stack" style={{ "--gap": "8px" } as React.CSSProperties}>
          {/* The fallback link (open on World) is the action bar's, so it shows once. */}
          <p className="small muted" role="status">
            {r.reason}
          </p>
        </div>
      ) : null}
      {q ? <Quote p={p} q={q} /> : null}
      {buy.phase.step === "done" ? (
        <p className={s.good} role="status">
          Bought on World.{" "}
          <a className="link" href={buy.phase.explorer} target="_blank" rel="noreferrer">
            View on Solscan ↗
          </a>{" "}
          It shows under World positions in your portfolio.
        </p>
      ) : null}
      {buy.phase.step === "failed" ? (
        <p className={s.bad} role="alert">
          {buy.phase.message}{" "}
          {buy.phase.explorer ? (
            <a className="link" href={buy.phase.explorer} target="_blank" rel="noreferrer">
              Solscan ↗
            </a>
          ) : null}
        </p>
      ) : null}
      {buy.phase.step === "unsure" ? (
        <p className={s.bad} role="alert">
          {buy.phase.message}{" "}
          {buy.phase.explorer ? (
            <a className="link" href={buy.phase.explorer} target="_blank" rel="noreferrer">
              Solscan ↗
            </a>
          ) : null}
        </p>
      ) : null}
      {STEP[buy.phase.step] ? (
        <p className={s.pulse} role="status">
          <span className={s.spinner} aria-hidden="true" />
          {STEP[buy.phase.step]}
        </p>
      ) : null}
    </div>
  );
}

function Quote({ p, q }: { p: WorldCoverPanel; q: WorldCoverQuote }) {
  const { cover } = p;
  return (
    <>
      <p className="small" data-testid="world-payline">
        <strong>{payLine(q.payUsd, q.getUsd, q.pays)}</strong>
      </p>
      {q.options.length > 1 ? <BracketPicker options={q.options} value={cover.market ?? q.marketTicker} onChange={cover.setMarket} /> : null}
      <p className="tiny faint num" data-testid="world-quote-meta">
        {Math.round(q.price * 1000) / 10}¢ a contract · max size {q.maxContracts !== null ? Math.floor(q.maxContracts).toLocaleString("en-US") : "?"} contracts ·{" "}
        {cover.stale ? <span className={s.bad}>quote stale, re-quoting</span> : `quoted ${cover.age}s ago`}
        {q.capped ? ` · capped at the book's size (you asked for ${usd(q.wantedUsd)})` : ""}
      </p>
      <ul className={s.caveats}>
        {p.args?.kind === "hedge" ? (
          <li className="tiny muted">
            Pays on the Fed&apos;s decision, not on the price move. A hawkish statement with the expected hike can still hurt the position while this pays nothing.
          </li>
        ) : p.args?.kind === "updown" ? (
          <li className="tiny muted">Settles on Chainlink&apos;s 60-second average price at the round&apos;s close, not the last tick. World redeems winning tokens automatically: the payout lands in your wallet as CASH, World&apos;s settlement token.</li>
        ) : (
          <li className="tiny muted">Pays on the hour&apos;s direction, not on reaching your liquidation price: a small move pays, a wick that recovers does not.</li>
        )}
        <li className="tiny muted">
          {p.args?.kind === "updown" ? "Each winning contract pays $1." : "Sized to pay your margin at risk."} Paid in USDC from your wallet; World routes it through its CASH token.
        </li>
      </ul>
      <MarketLink p={p} q={q} />
      {q.needsAttest && p.asking ? <Residence p={p} /> : null}
    </>
  );
}

/** World is not open everywhere: the visitor's country, once, when they press buy (Eligibility). */
function Residence({ p }: { p: WorldCoverPanel }) {
  return <Eligibility autoFocus onDone={p.onAttested} />;
}

/** "Market details": the bracket or round's own market view, in a dialog over the ticket. */
function MarketLink({ p, q }: { p: WorldCoverPanel; q: WorldCoverQuote }) {
  return (
    <>
      <button type="button" className={`link small ${w.marketLink}`} onClick={() => p.setViewing(q.marketTicker)} data-testid="world-market-open">
        Market details: book, fills, rules ›
      </button>
      {p.viewing ? <MarketDialog id={p.viewing} outcome={q.side} restricted={null} onClose={() => p.setViewing(null)} /> : null}
    </>
  );
}

/**
 * World's brackets as a radio list: each with the crowd's probability as a bar,
 * the one being bought marked. Arrow keys move the pick, as a native radio group does.
 */
function BracketPicker({ options, value, onChange }: { options: WorldCoverQuote["options"]; value: string; onChange: (ticker: string) => void }) {
  const move = (from: number, by: number) => {
    const next = options[(from + by + options.length) % options.length];
    onChange(next.ticker);
    requestAnimationFrame(() => document.getElementById(`wb-${next.ticker}`)?.focus());
  };
  return (
    <div className={w.picker} role="radiogroup" aria-label="World bracket to buy">
      <span className={w.pickerHead}>Bracket to buy</span>
      {options.map((o, i) => {
        const on = o.ticker === value;
        return (
          <button
            key={o.ticker}
            id={`wb-${o.ticker}`}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            className={w.bracket}
            onClick={() => onChange(o.ticker)}
            onKeyDown={(e) => {
              const by = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
              if (!by) return;
              e.preventDefault();
              move(i, by);
            }}
          >
            <span className={w.mark} aria-hidden="true" />
            <span className={w.bracketLabel}>{o.label}</span>
            <span className={`${w.bracketProb} num`}>{o.prob !== null ? fmtProb(o.prob) : "—"}</span>
            <span className={w.bracketBar} aria-hidden="true">
              <span style={{ width: `${Math.max(2, (o.prob ?? 0) * 100)}%` }} />
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** The action bar's half: the buy button, or why there is none. */
export function WorldCoverAction({ p, demo, authority, label }: { p: WorldCoverPanel; demo: boolean; authority: string | null; label: string }) {
  const { cover, q, buy, wallet } = p;
  if (cover.loading && !cover.result) return <span className="small muted">Quoting World…</span>;
  if (buy.phase.step === "done") return <span className={s.good}>Bought on World.</span>;
  if (buy.phase.step === "unsure")
    return (
      <span className="row wrap">
        {buy.phase.signature ? (
          <button className="btn" type="button" onClick={buy.recheck}>
            Check again
          </button>
        ) : null}
        {buy.phase.held ? (
          buy.phase.signature ? null : (
            <button className="btn" type="button" disabled>
              Waiting for the send to expire…
            </button>
          )
        ) : (
          <button className="btn" type="button" onClick={buy.reset}>
            Buy again
          </button>
        )}
      </span>
    );
  if (!q) {
    const r = cover.result;
    if (r && r.state !== "ok" && r.fallback)
      return (
        <a className="btn" href={r.fallback.url} target="_blank" rel="noreferrer">
          {r.fallback.label} ↗
        </a>
      );
    return <span className="small muted">{r && r.state !== "ok" ? r.reason : "No World quote."}</span>;
  }
  if (demo) return <span className="small muted">Demo book: World prices live, nothing to buy.</span>;
  if (!q.executable && !q.needsAttest) return <span className="small muted">Quote only: {q.blockedReason}</span>;
  if (wallet.status !== "connected" || (authority && wallet.address !== authority)) return <WalletMenu label="Connect wallet to buy" />;
  if (q.needsAttest)
    return (
      <button className="btn btn-primary" type="button" data-testid="world-buy" disabled={p.asking} onClick={() => p.setAsking(true)}>
        {p.asking ? "Confirm where you live above" : `${label} for ${usd(q.payUsd)}`}
      </button>
    );
  return (
    <button
      className="btn btn-primary"
      type="button"
      data-testid="world-buy"
      disabled={buy.busy || cover.stale}
      onClick={() => wallet.address && void buy.buy(wallet.address, { payUsd: q.payUsd, getUsd: q.getUsd, marketTicker: q.marketTicker })}
    >
      {buy.busy ? "Working…" : cover.stale ? "Re-quoting…" : signAgain(buy.phase) ? `Sign again for ${usd(q.payUsd)}` : `${label} for ${usd(q.payUsd)}`}
    </button>
  );
}
