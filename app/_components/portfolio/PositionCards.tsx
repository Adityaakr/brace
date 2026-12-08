"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { px, priceDecimals, qty, signedPct, signedUsd, usd } from "@/lib/terminal/format";
import { bandOf, holdReleases, leverageForHold, oddsByEvent } from "@/lib/terminal/risk";
import { BAND_LABEL, fmtProb } from "../../_lib/format";
import { explorerTx } from "@/lib/trade/client";
import type { Position } from "@/lib/types";
import { hedgeHref, neutralizeHref, tradeHref } from "../../_lib/links";
import { useNow } from "../../trade/_components/useNow";
import { ClientTime } from "../ClientTime";
import { positionView, type PositionView } from "./figures";
import { useLive, useLiveAccount, type Pending } from "./live";
import s from "./positions.module.css";

/**
 * Open positions as cards, live from Phoenix: market, side and leverage; size
 * in coin and dollars; entry, mark, liquidation price and how far it is;
 * unrealized PnL and ROE; margin; settled funding; TP/SL; and the modeled
 * odds of liquidation through each of the next releases that move it. Close,
 * reduce and TP/SL are simulated on mainnet and signed by the owner's wallet;
 * Neutralize opens the event ticket.
 */
export function PositionCards({ limit, compact = false, emptyHint }: { limit?: number; compact?: boolean; emptyHint?: React.ReactNode }) {
  const { owner, specs, classes, events, now: serverNow, readOnly, retry, pending, specState, switching } = useLive();
  const { acct, status } = useLiveAccount();
  const now = useNow(60_000, serverNow);
  const [tpsl, setTpsl] = useState<string | null>(null);

  if (!acct) {
    if (status.phase === "error") {
      // Nothing read yet and Phoenix (and Brace's server) failing: say so, never an empty list.
      return (
        <div className="empty" role="alert" data-testid="positions-error">
          <strong>Could not load your Phoenix positions.</strong>
          <p>{status.message} Brace keeps trying on its own.</p>
          <button type="button" className="btn btn-sm" onClick={retry} data-testid="positions-retry">
            Retry now
          </button>
        </div>
      );
    }
    return (
      <div className={s.state} role="status" aria-live="polite" data-testid="positions-loading">
        {switching ? `Switching to ${switching.slice(0, 4)}…${switching.slice(-4)}: reading its positions from Phoenix…` : "Reading your positions from Phoenix…"}
      </div>
    );
  }
  const note = <SyncNote pending={pending} />;
  const rows = acct.account.positions;
  if (!rows.length) {
    // An empty last read while Phoenix is failing is not "no positions": say what is known.
    const failing = status.phase === "error";
    return (
      <>
        {note}
        <div className="empty" data-testid="positions-empty">
          <strong>{failing ? "Checking your positions…" : "No open positions."}</strong>
          <p>
            {failing ? (
              <>
                {status.message} The read from <ClientTime at={acct.fetchedAt} /> showed none.
              </>
            ) : (
              (emptyHint ?? "Open one from any market; it shows here with its liq odds through the next events.")
            )}
          </p>
          {failing ? (
            <button type="button" className="btn btn-sm" onClick={retry}>
              Retry now
            </button>
          ) : (
            <Link href={tradeHref("SOL")} className="btn btn-sm btn-primary" prefetch={false}>
              Trade
            </Link>
          )}
        </div>
      </>
    );
  }
  const shown = limit ? rows.slice(0, limit) : rows;
  return (
    <div className={s.list} data-compact={compact ? "" : undefined}>
      {status.phase === "error" ? (
        <p className={s.stale} role="status" data-testid="positions-stale">
          {status.message} Showing {rows.length === 1 ? "the position" : `all ${rows.length} positions`} as read at <ClientTime at={acct.fetchedAt} />.{" "}
          <button type="button" className={s.inline} onClick={retry}>
            Retry now
          </button>
        </p>
      ) : null}
      {note}
      {shown.map((p) => {
        const spec = specs.get(p.symbol);
        // A market this page has no spec for yet: show what Phoenix reports for it rather than hide it.
        if (!spec) return <BasicCard key={p.id} p={p} state={specState(p.symbol)} />;
        const v = positionView(p, acct, spec.maintenanceFactor, oddsByEvent(p, classes[p.symbol] ?? "crypto", events, now, compact ? 2 : 3, {}, true));
        const syncing = pending && pending.key === v.key && pending.state !== "shown";
        return <Card key={p.id} v={v} owner={owner} readOnly={readOnly} compact={compact} syncing={Boolean(syncing)} tpslOpen={tpsl === p.id} onTpsl={(o) => setTpsl(o ? p.id : null)} />;
      })}
      {limit && rows.length > limit ? (
        <Link href="/portfolio" className="link small" prefetch={false}>
          All {rows.length} positions ›
        </Link>
      ) : null}
    </div>
  );
}

/** What happened to the last transaction: confirmed on Solana, then shown by Phoenix (or not yet). */
function SyncNote({ pending }: { pending: Pending | null }) {
  const { retry } = useLive();
  if (!pending) return null;
  const tx = (
    <a href={explorerTx(pending.signature)} target="_blank" rel="noreferrer" className="link">
      tx ↗
    </a>
  );
  return (
    <p className={s.sync} role="status" aria-live="polite" data-state={pending.state} data-testid="sync-note">
      {pending.state === "shown" ? (
        <>
          {pending.label} confirmed ({tx}) and now shows on Phoenix.
        </>
      ) : pending.state === "late" ? (
        <>
          {pending.label} confirmed on Solana ({tx}); Phoenix has not shown it yet. It appears on the next read.{" "}
          <button type="button" className={s.inline} onClick={retry}>
            Read now
          </button>
        </>
      ) : (
        <>
          {pending.label} {pending.slot !== null ? "confirmed on Solana" : "sent by your wallet"} ({tx}). Updating from Phoenix…
        </>
      )}
    </p>
  );
}

/**
 * A position in a market whose lot size this page does not have: what
 * Phoenix itself reports (market, side, value, entry, margin mode) and a
 * link to the market, never a missing row. Its size, liq odds and actions
 * appear once the spec arrives.
 */
function BasicCard({ p, state }: { p: Position; state: "ok" | "loading" | "missing" }) {
  return (
    <article className={s.card} data-side={p.side} aria-label={`${p.symbol} ${p.side} position`} data-testid="position-card" data-basic="">
      <header className={s.top}>
        <div className={s.id}>
          <Link href={tradeHref(p.symbol)} className={s.sym} prefetch={false}>
            {p.symbol}
          </Link>
          <span className={s.side} data-side={p.side}>
            {p.side === "long" ? "Long" : "Short"}
          </span>
          <span className={s.mode}>{p.marginMode === "isolated" ? `Isolated #${p.subaccountIndex}` : "Cross"}</span>
        </div>
        <div className={s.pnl} data-up="">
          <strong className="num">{usd(p.notional)}</strong>
          <span className="num">value on Phoenix</span>
        </div>
      </header>
      <p className={s.none}>
        {state === "missing"
          ? `Brace could not load ${p.symbol}'s market details, so its size, liquidation price and odds are not shown. The position is open on Phoenix.`
          : `Loading ${p.symbol}'s market details for size, liquidation price and odds…`}{" "}
        Entry {px(p.entryPrice, priceDecimals(p.entryPrice))}.
      </p>
      <div className={s.actions}>
        <Link href={tradeHref(p.symbol)} className="btn btn-sm" prefetch={false}>
          Open {p.symbol} ›
        </Link>
      </div>
    </article>
  );
}

/** Odds "Fix my odds" accepts through the hold from a card (the ticket lets the trader move the target). */
const FIX_ACCEPT = 0.05;

function Card({ v, owner, readOnly, compact, syncing, tpslOpen, onTpsl }: { v: PositionView; owner: string; readOnly: boolean; compact: boolean; syncing: boolean; tpslOpen: boolean; onTpsl: (open: boolean) => void }) {
  const { transact, events, classes, specs } = useLive();
  const router = useRouter();
  const { p } = v;
  const dp = priceDecimals(p.markPrice);
  const long = p.side === "long";
  const up = p.unrealizedPnl >= 0;
  const next = v.odds[0];
  // "Fix my odds": open Neutralize on Timeout at the largest leverage under 5% through the hold. Solved on click (~20 ms).
  const fixable = !readOnly && !!next && (next.holdThrough ?? 0) > FIX_ACCEPT && p.leverage > 1;
  const fixOdds = () => {
    if (!next) return;
    const cls = classes[p.symbol] ?? "crypto";
    const at = Date.now();
    const fix = leverageForHold(
      { symbol: p.symbol, side: p.side, maintenanceRate: p.maintenanceRate, assetClass: cls },
      next.event,
      holdReleases(p.symbol, cls, events, next.event, at),
      at,
      FIX_ACCEPT,
      specs.get(p.symbol)?.maxLeverage ?? Math.ceil(p.leverage),
    );
    const href = neutralizeHref(owner, p.id, next.event.id, fix && fix.leverage < p.leverage ? { leverage: fix.leverage } : undefined);
    if (href) router.push(href);
  };

  const cut = (frac: number) =>
    transact({
      req: {
        action: "order",
        authority: owner,
        symbol: p.symbol,
        subaccountIndex: p.subaccountIndex,
        side: long ? "sell" : "buy",
        size: Number((p.size * frac).toPrecision(8)),
        reduceOnly: true,
        slippageBps: 100,
        orderType: "market",
      },
      title: frac === 1 ? `Close ${p.symbol} ${p.side} · ${qty(p.size, 4)} ${p.symbol}` : `Reduce ${p.symbol} ${p.side} by ${frac * 100}%`,
      signLabel: frac === 1 ? "Sign and close" : "Sign and reduce",
    });

  return (
    <article className={s.card} data-side={p.side} aria-label={`${p.symbol} ${p.side} position`} data-testid="position-card">
      <header className={s.top}>
        <div className={s.id}>
          <Link href={tradeHref(p.symbol)} className={s.sym} prefetch={false}>
            {p.symbol}
          </Link>
          <span className={s.side} data-side={p.side}>
            {long ? "Long" : "Short"} {Number.isFinite(p.leverage) ? `${p.leverage.toFixed(1)}x` : ""}
          </span>
          <span className={s.mode}>{p.marginMode === "isolated" ? `Isolated #${p.subaccountIndex}` : "Cross"}</span>
          {syncing ? (
            <span className={s.mode} data-testid="position-syncing">
              Updating…
            </span>
          ) : null}
        </div>
        <div className={s.pnl} data-up={up ? "" : undefined}>
          <strong className="num">{signedUsd(p.unrealizedPnl)}</strong>
          <span className="num">{signedPct(v.roe, 1)} ROE</span>
        </div>
      </header>

      <dl className={s.grid}>
        <div>
          <dt>Size</dt>
          <dd className="num">
            {qty(p.size, p.size >= 100 ? 2 : 4)} {p.symbol}
            <small>{usd(p.notional)}</small>
          </dd>
        </div>
        <div>
          <dt>Entry</dt>
          <dd className="num">{px(p.entryPrice, dp)}</dd>
        </div>
        <div>
          <dt>Mark</dt>
          <dd className="num">{px(p.markPrice, dp)}</dd>
        </div>
        <div>
          <dt>Liq. price</dt>
          <dd className="num" data-tone="liq">
            {v.liq !== null ? px(v.liq, dp) : "None"}
            <small>{v.liqMove !== null ? `${signedPct(v.liqMove, 1)} away` : "equity covers a fall to zero"}</small>
          </dd>
        </div>
        <div>
          <dt>Margin</dt>
          <dd className="num">
            {usd(v.margin)}
            <small>{p.marginMode === "isolated" ? "isolated equity" : "initial, cross"}</small>
          </dd>
        </div>
        <div>
          <dt>Funding</dt>
          <dd className="num">
            {v.funding === null ? "—" : signedUsd(v.funding)}
            <small>settled to date</small>
          </dd>
        </div>
        {v.triggers ? (
          <div>
            <dt>TP / SL</dt>
            <dd className="num">
              {v.triggers.takeProfit ? px(v.triggers.takeProfit, dp) : "—"} / {v.triggers.stopLoss ? px(v.triggers.stopLoss, dp) : "—"}
            </dd>
          </div>
        ) : null}
      </dl>

      <div className={s.events} aria-label="Liq odds through the next releases">
        <span className={s.evLabel}>Liq odds through</span>
        {v.odds.length ? (
          v.odds.map((o) => {
            // Badges read the whole hold (now to the end of the window); the window alone is in the title.
            const hold = o.holdThrough ?? o.withEvent;
            const band = bandOf(hold);
            const href = !readOnly ? neutralizeHref(owner, p.id, o.event.id) : undefined;
            return (
              <Link
                key={o.event.id}
                href={href ?? `/e/${o.event.id}`}
                className={s.ev}
                data-band={band}
                prefetch={false}
                title={`${o.event.title}: ${fmtProb(hold)} held from now through its window; ${fmtProb(o.withEvent)} in the 90-minute window alone vs ${fmtProb(o.quiet)} quiet`}
              >
                <span>{o.event.short}</span>
                <b className="num">{fmtProb(hold)}</b>
                <i>{BAND_LABEL[band]}</i>
              </Link>
            );
          })
        ) : (
          <span className={s.none}>no scheduled release moves {p.symbol} in the next 30 days</span>
        )}
      </div>

      <div className={s.actions}>
        <button type="button" className="btn btn-sm btn-primary" onClick={() => cut(1)} data-testid="close-position">
          Close
        </button>
        <button type="button" className="btn btn-sm" onClick={() => cut(0.5)}>
          Reduce 50%
        </button>
        {!compact ? (
          <button type="button" className="btn btn-sm" onClick={() => cut(0.25)}>
            Reduce 25%
          </button>
        ) : null}
        <button type="button" className="btn btn-sm" onClick={() => onTpsl(!tpslOpen)} aria-expanded={tpslOpen}>
          TP / SL
        </button>
        {fixable ? (
          <button type="button" className="btn btn-sm" onClick={fixOdds} title={`Cut to the largest leverage under ${FIX_ACCEPT * 100}% through ${next!.event.short}: a reduce-only order you sign`}>
            Fix my odds
          </button>
        ) : null}
        {next && !readOnly && neutralizeHref(owner, p.id, next.event.id) ? (
          <>
            <Link href={neutralizeHref(owner, p.id, next.event.id)!} className="btn btn-sm" prefetch={false} data-testid="position-neutralize">
              Neutralize
            </Link>
            <Link href={`${neutralizeHref(owner, p.id, next.event.id)!}&play=hedge`} className="btn btn-sm" prefetch={false} title={`Buy World's outcome that pays if ${next.event.short} goes against this position`} data-testid="position-hedge">
              Hedge
            </Link>
          </>
        ) : null}
        {next && !readOnly ? (
          <Link href={hedgeHref({ address: owner, positionId: p.id, eventId: next.event.id })} className="btn btn-sm" prefetch={false} title={`The payoff of hedging or neutralizing this position through ${next.event.short}, in every scenario`} data-testid="position-payoffs">
            Payoffs
          </Link>
        ) : null}
        <Link href={tradeHref(p.symbol)} className={`btn btn-sm btn-ghost ${s.trade}`} prefetch={false}>
          Trade {p.symbol} ›
        </Link>
      </div>
      {tpslOpen ? <TpSl v={v} owner={owner} onClose={() => onTpsl(false)} /> : null}
    </article>
  );
}

/** Take-profit / stop-loss for the whole position, validated against the mark before it is simulated. */
function TpSl({ v, owner, onClose }: { v: PositionView; owner: string; onClose: () => void }) {
  const { transact } = useLive();
  const { p } = v;
  const dp = priceDecimals(p.markPrice);
  const [tp, setTp] = useState(v.triggers?.takeProfit ? v.triggers.takeProfit.toFixed(dp) : "");
  const [sl, setSl] = useState(v.triggers?.stopLoss ? v.triggers.stopLoss.toFixed(dp) : "");
  const tpN = Number(tp) > 0 ? Number(tp) : null;
  const slN = Number(sl) > 0 ? Number(sl) : null;
  const long = p.side === "long";
  const tpBad = tpN !== null && (long ? tpN <= p.markPrice : tpN >= p.markPrice);
  const slBad = slN !== null && (long ? slN >= p.markPrice : slN <= p.markPrice);
  const slPastLiq = slN !== null && v.liq !== null && (long ? slN <= v.liq : slN >= v.liq);
  const bad = tpBad || slBad || (tpN === null && slN === null);
  return (
    <form
      className={s.tpsl}
      onSubmit={(e) => {
        e.preventDefault();
        if (bad) return;
        transact({
          req: { action: "tpsl", authority: owner, symbol: p.symbol, subaccountIndex: p.subaccountIndex, positionSide: p.side, takeProfit: tpN, stopLoss: slN },
          title: `TP / SL on ${p.symbol} ${p.side}`,
          signLabel: "Sign and set",
        });
        onClose();
      }}
    >
      <label>
        <span>Take profit ({long ? "above" : "below"} {px(p.markPrice, dp)})</span>
        <input inputMode="decimal" value={tp} onChange={(e) => setTp(e.target.value.replace(/[^0-9.]/g, ""))} aria-invalid={tpBad || undefined} />
      </label>
      <label>
        <span>Stop loss ({long ? "below" : "above"} {px(p.markPrice, dp)})</span>
        <input inputMode="decimal" value={sl} onChange={(e) => setSl(e.target.value.replace(/[^0-9.]/g, ""))} aria-invalid={slBad || undefined} />
      </label>
      {tpBad ? <p className={s.warn}>Take profit must be {long ? "above" : "below"} the mark.</p> : null}
      {slBad ? <p className={s.warn}>Stop loss must be {long ? "below" : "above"} the mark.</p> : null}
      {slPastLiq ? <p className={s.warn}>That stop sits past the liquidation price ({px(v.liq, dp)}); liquidation would come first.</p> : null}
      <div className={s.tpslActions}>
        <button type="submit" className="btn btn-sm btn-primary" disabled={bad}>
          Review
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
