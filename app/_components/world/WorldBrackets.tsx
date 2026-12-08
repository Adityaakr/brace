"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import type { Outcome } from "@/lib/world/market";
import { fmtProb } from "../../_lib/format";
import w from "./cover.module.css";

const loadView = () => import("./market/WorldMarketDialog");
const MarketDialog = dynamic(loadView, { ssr: false });

export interface BracketRow {
  ticker: string;
  label: string;
  prob: number | null;
  yesBid: number | null;
  yesAsk: number | null;
}

const pct = (x: number | null) => (x === null ? "—" : fmtProb(x));
const cents = (x: number | null) => (x === null ? "—" : `${Math.round(x * 1000) / 10}¢`);

/**
 * World's brackets on the event page. Each row opens that bracket's market
 * view (odds over the week, the book, fills, rules, the ticket and Brace
 * AI's read against the trader's book) in a dialog; the line under them
 * names the bracket that hedges a long and a short, and opens it the same
 * way. Buying happens only in the market view, never inline.
 */
export function WorldBrackets({
  title,
  rows,
  hawkish,
  dovish,
  restricted,
}: {
  title: string;
  rows: BracketRow[];
  hawkish: string;
  dovish: string;
  restricted: string | null;
}) {
  const [open, setOpen] = useState<{ ticker: string; outcome: Outcome } | null>(null);
  const lead = rows.reduce<BracketRow | null>((a, b) => (!a || (b.prob ?? -1) > (a.prob ?? -1) ? b : a), null);
  const forLong = rows.find((r) => r.label === hawkish) ?? null;
  const forShort = rows.find((r) => r.label === dovish) ?? null;
  return (
    <>
      <ul className={w.mkt} aria-label={`${title} on World`} data-testid="world-brackets" onPointerEnter={() => void loadView()}>
        {rows.map((m) => (
          <li key={m.ticker} className={w.mktRow} data-lead={m === lead ? "" : undefined}>
            <button
              type="button"
              className={w.mktBtn}
              onClick={() => setOpen({ ticker: m.ticker, outcome: "yes" })}
              title={`bid ${cents(m.yesBid)} · ask ${cents(m.yesAsk)}`}
              aria-label={`${m.label}: ${pct(m.prob)}. Open the market`}
              data-testid="world-bracket"
            >
              <span className={w.mktLabel}>
                <span>{m.label}</span> <span className={w.mktAsk}>buy {cents(m.yesAsk)}</span>
              </span>
              <span className={w.mktBar} aria-hidden="true">
                <span className="fill" style={{ width: `${Math.max(1.5, (m.prob ?? 0) * 100)}%` }} />
              </span>
              <span className={w.mktProb}>{pct(m.prob)}</span>
            </button>
          </li>
        ))}
      </ul>
      {forLong || forShort ? (
        <p className={w.hedgeLine} data-testid="world-hedge-line">
          <strong>Hedging a Phoenix position?</strong>
          {forLong ? (
            <button type="button" onClick={() => setOpen({ ticker: forLong.ticker, outcome: "yes" })}>
              Long: Yes on “{forLong.label}” ›
            </button>
          ) : null}
          {forShort ? (
            <button type="button" onClick={() => setOpen({ ticker: forShort.ticker, outcome: "yes" })}>
              Short: Yes on “{forShort.label}” ›
            </button>
          ) : null}
        </p>
      ) : null}
      {open ? <MarketDialog id={open.ticker} outcome={open.outcome} restricted={restricted} onClose={() => setOpen(null)} /> : null}
    </>
  );
}
