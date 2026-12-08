"use client";

import { useEffect, useState } from "react";
import { cents, tradeLine, type DepthLevel, type MarketTrade, type Outcome, type WorldMarketView } from "@/lib/world/market";
import m from "./market.module.css";

const usd = (x: number) => `$${x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qty = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: x < 100 ? 2 : 0 });

export function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}

interface DepthState {
  state: "loading" | "ok" | "error";
  levels: DepthLevel[];
  refused: number[];
  message?: string;
}

/** Depth for one outcome, from /api/world/market/{t}/depth: re-read every 10 s while open and visible. */
function useDepth(ticker: string, outcome: Outcome, on: boolean): DepthState {
  const [st, setSt] = useState<(DepthState & { key: string }) | null>(null);
  const key = `${ticker}:${outcome}`;
  useEffect(() => {
    if (!on) return;
    const ac = new AbortController();
    const read = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const r = await fetch(`/api/world/market/${encodeURIComponent(ticker)}/depth?outcome=${outcome}`, { signal: ac.signal, cache: "no-store" });
        const j = (await r.json().catch(() => ({}))) as { levels?: DepthLevel[]; refused?: number[]; error?: string };
        if (ac.signal.aborted) return;
        if (!r.ok || !Array.isArray(j.levels)) setSt((s) => (s?.key === key && s.state === "ok" ? s : { key, state: "error", levels: [], refused: [], message: j.error }));
        else setSt({ key, state: "ok", levels: j.levels, refused: j.refused ?? [] });
      } catch {
        if (!ac.signal.aborted) setSt((s) => (s?.key === key && s.state === "ok" ? s : { key, state: "error", levels: [], refused: [] }));
      }
    };
    void read();
    const t = setInterval(() => void read(), 10_000);
    return () => {
      ac.abort();
      clearInterval(t);
    };
  }, [ticker, outcome, on, key]);
  return st && st.key === key ? st : { state: "loading", levels: [], refused: [] };
}

/**
 * The order book for one outcome. World publishes the top level of its book
 * (best bid and ask with their size), and fills orders through an AMM, so
 * depth past the top is what World's Order API quotes for growing spends:
 * each row is what the next slice of money buys and at what price.
 */
export function BookPanel({ view, outcome, setOutcome, on }: { view: WorldMarketView; outcome: Outcome; setOutcome: (o: Outcome) => void; on: boolean }) {
  const top = outcome === "yes" ? view.book.yes : view.book.no;
  const depth = useDepth(view.ticker, outcome, on && view.status !== "finalized" && view.status !== "determined");
  const label = outcome === "yes" ? view.yesLabel : view.noLabel;
  const spread = top?.ask != null && top?.bid != null ? top.ask - top.bid : null;
  const maxQty = Math.max(top?.askQty ?? 0, top?.bidQty ?? 0, 1);
  const maxCum = Math.max(1, ...depth.levels.map((l) => l.cumContracts));
  const last = view.trades.find((t) => t.outcome === outcome);
  return (
    <div data-testid="world-book">
      <div className={m.bookTop}>
        <div className={m.seg} role="group" aria-label="Outcome">
          {(["yes", "no"] as const).map((o) => (
            <button key={o} type="button" aria-pressed={outcome === o} onClick={() => setOutcome(o)}>
              {o === "yes" ? view.yesLabel : view.noLabel}
            </button>
          ))}
        </div>
        <span className={`${m.faint} small`}>{last ? `Last ${cents(last.price)}` : "No fills yet"}</span>
      </div>

      <div className={m.book} role="table" aria-label={`World's book for ${label}`}>
        <div className={`${m.bookRow} ${m.bookHead}`} role="row">
          <span role="columnheader">Price</span>
          <span role="columnheader">Shares</span>
          <span role="columnheader">Total</span>
        </div>
        <div className={`${m.bookRow} ${m.ask}`} role="row" data-testid="world-book-ask">
          <span role="cell" className="num">{cents(top?.ask ?? null)}</span>
          <span role="cell" className="num">{top?.askQty != null ? qty(top.askQty) : "—"}</span>
          <span role="cell" className="num">{top?.ask != null && top.askQty != null ? usd(top.ask * top.askQty) : "—"}</span>
          <span className={m.bookBar} style={{ width: `${((top?.askQty ?? 0) / maxQty) * 100}%` }} aria-hidden="true" />
        </div>
        <div className={m.spread} role="row">
          <span role="cell">Spread {spread !== null ? cents(spread) : "—"}</span>
          <span role="cell" className="num">
            Mid {top?.ask != null && top?.bid != null ? cents((top.ask + top.bid) / 2) : "—"}
          </span>
        </div>
        <div className={`${m.bookRow} ${m.bid}`} role="row" data-testid="world-book-bid">
          <span role="cell" className="num">{cents(top?.bid ?? null)}</span>
          <span role="cell" className="num">{top?.bidQty != null ? qty(top.bidQty) : "—"}</span>
          <span role="cell" className="num">{top?.bid != null && top.bidQty != null ? usd(top.bid * top.bidQty) : "—"}</span>
          <span className={m.bookBar} style={{ width: `${((top?.bidQty ?? 0) / maxQty) * 100}%` }} aria-hidden="true" />
        </div>
      </div>

      <h4 className={`${m.cardTitle} ${m.depthTitle}`}>Depth to buy {label}</h4>
      <div className={m.book} role="table" aria-label={`What growing orders of ${label} fill at`} data-testid="world-depth" aria-busy={depth.state === "loading"}>
        <div className={`${m.bookRow} ${m.bookHead} ${m.depthRow}`} role="row">
          <span role="columnheader">Spend</span>
          <span role="columnheader">Shares</span>
          <span role="columnheader">Avg</span>
          <span role="columnheader" title="What the last dollars of this size pay per share">Marginal</span>
        </div>
        {depth.state === "loading"
          ? [0, 1, 2].map((i) => (
              <div key={i} className={`${m.bookRow} ${m.depthRow}`} role="row">
                <span className={`${m.skelCell} shimmer`} />
                <span className={`${m.skelCell} shimmer`} />
                <span className={`${m.skelCell} shimmer`} />
                <span className={`${m.skelCell} shimmer`} />
              </div>
            ))
          : depth.levels.map((l) => (
              <div key={l.cumUsd} className={`${m.bookRow} ${m.depthRow} ${m.ask}`} role="row">
                <span role="cell" className="num">{usd(l.cumUsd)}</span>
                <span role="cell" className="num">{qty(l.cumContracts)}</span>
                <span role="cell" className="num">{(l.avg * 100).toFixed(1)}¢</span>
                <span role="cell" className="num">{(l.price * 100).toFixed(1)}¢</span>
                <span className={m.bookBar} style={{ width: `${(l.cumContracts / maxCum) * 100}%` }} aria-hidden="true" />
              </div>
            ))}
        {depth.state === "ok" && depth.refused.length ? (
          <div className={`${m.bookRow} ${m.depthRow}`} role="row">
            <span role="cell" className="num">{usd(depth.refused[0])}+</span>
            <span role="cell" className={m.faint} style={{ gridColumn: "2 / -1", textAlign: "left" }}>
              World routes no order this size right now
            </span>
          </div>
        ) : null}
        {depth.state === "error" ? (
          <p className={m.note} role="status">
            {depth.message ?? "World did not quote depth just now."}
          </p>
        ) : null}
      </div>
      <p className={m.note}>
        World publishes the top level of its book. Its outcomes fill through an automated market maker, so depth is World&apos;s own Order API priced at growing spends
        (quotes only, nothing is sent), refreshed every 10 s. Prices include World&apos;s fees.
      </p>
    </div>
  );
}

/** Recent fills, World's activity style: "Bought 2 Down · $1.00 (45.5¢) · 23s ago". */
export function ActivityPanel({ view, now }: { view: WorldMarketView; now: number }) {
  const [all, setAll] = useState(false);
  const rows: MarketTrade[] = all ? view.trades : view.trades.slice(0, 8);
  if (!view.trades.length) {
    return (
      <p className={`${m.faint} small`} data-testid="world-activity">
        {view.missing.includes("trades") ? "World's fills did not load. They refresh every 10 s." : "No fills on this market yet."}
      </p>
    );
  }
  return (
    <div data-testid="world-activity">
      <ul className={m.feed}>
        {rows.map((t) => (
          <li key={t.id}>
            <span className={m.avatar} data-o={t.outcome} aria-hidden="true">
              {(t.outcome === "yes" ? view.yesLabel : view.noLabel).slice(0, 1)}
            </span>
            <span className={m.feedMain}>
              <span>{tradeLine(t, { yes: view.yesLabel, no: view.noLabel })}</span>
              <span>
                {usd(t.usd)}{t.price !== null ? ` (${(t.price * 100).toFixed(1)}¢)` : ""}
              </span>
            </span>
            <a className={m.ago} href={`https://solscan.io/tx/${t.signature}`} target="_blank" rel="noreferrer" title="View on Solscan">
              {ago(now - t.at)}
            </a>
          </li>
        ))}
      </ul>
      {view.trades.length > 8 ? (
        <button type="button" className={m.more} onClick={() => setAll((a) => !a)}>
          {all ? "Show fewer" : `See more (${view.trades.length - 8})`}
        </button>
      ) : null}
    </div>
  );
}

const utc = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });

export function RulesPanel({ view, restricted }: { view: WorldMarketView; restricted: string | null }) {
  return (
    <div className={m.rules} data-testid="world-rules">
      {view.rules.length ? view.rules.map((r, i) => <p key={i}>{r}</p>) : <p className={m.faint}>World has not published rules for this market.</p>}
      <p className={m.source}>
        Resolution source:{" "}
        {view.settlement?.url ? (
          <a className="link" href={view.settlement.url} target="_blank" rel="noreferrer">
            {view.settlement.name} ↗
          </a>
        ) : (
          (view.settlement?.name ?? "as World's rules state")
        )}
        {view.kind === "round" ? " · 60-second average price at open and at close" : null}
      </p>
      <p className={`${m.faint} small`}>
        {view.openTime ? `Opened ${utc.format(view.openTime)} UTC · ` : ""}
        {view.closeTime ? `closes ${utc.format(view.closeTime)} UTC · ` : ""}
        <span className="num">{view.ticker}</span>
        {restricted ? null : (
          <>
            {" · "}
            <a className="link" href={view.url} target="_blank" rel="noreferrer">
              Open on World ↗
            </a>
          </>
        )}
      </p>
    </div>
  );
}

/** The market's outcomes: Up and Down for a round, every bracket for an event (picking one moves the view to it). */
export function OutcomesPanel({ view, onPick, outcome, setOutcome }: { view: WorldMarketView; onPick: (ticker: string) => void; outcome: Outcome; setOutcome: (o: Outcome) => void }) {
  if (view.kind === "event" && view.siblings.length) {
    return (
      <ul className={m.outcomes} data-testid="world-outcomes">
        {view.siblings.map((s) => (
          <li key={s.ticker}>
            <button type="button" className={m.outcome} aria-current={s.ticker === view.ticker} onClick={() => onPick(s.ticker)}>
              <span>{s.label}</span>
              <span className="num">{s.prob !== null ? `${Math.round(s.prob * 100)}%` : "—"}</span>
              <span className={`${m.faint} num`}>Yes {cents(s.yesAsk)}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  }
  const rows: { o: Outcome; label: string; prob: number | null; ask: number | null; bid: number | null }[] = [
    { o: "yes", label: view.yesLabel, prob: view.prob, ask: view.yesAsk, bid: view.yesBid },
    { o: "no", label: view.noLabel, prob: view.prob !== null ? 1 - view.prob : null, ask: view.noAsk, bid: view.noBid },
  ];
  return (
    <ul className={m.outcomes} data-testid="world-outcomes">
      {rows.map((r) => (
        <li key={r.o}>
          <button type="button" className={m.outcome} aria-current={outcome === r.o} onClick={() => setOutcome(r.o)}>
            <span>{r.label}</span>
            <span className="num">{r.prob !== null ? `${Math.round(r.prob * 100)}%` : "—"}</span>
            <span className={`${m.faint} num`}>
              {cents(r.bid)} / {cents(r.ask)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
