"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useWallet } from "@/lib/wallet/store";
import { cents, type Outcome, type WorldMarketView } from "@/lib/world/market";
import type { WorldCoverQuote, WorldCoverRefusal, WorldPosition } from "@/lib/world/types";
import { WalletMenu } from "../../trade/WalletMenu";
import { Eligibility } from "../Eligibility";
import { signAgain, useWorldBuy, useWorldCover, type WorldCoverArgs } from "../useWorldCover";
import m from "./market.module.css";

/**
 * The market view's ticket, World-style: Buy or Sell, the outcome with its
 * price, an amount in dollars ($5, $50, $100, Max or typed), then what that
 * buys at World's live quote (shares, average price, payout if it wins,
 * fees, price impact against the book) and one button. The buy is the same
 * path as every World ticket: World's Order API with the wallet, signed in
 * the trader's wallet, landed through World's Lander (useWorldBuy).
 *
 * Where-you-live is asked only when the trader presses the button and World
 * needs it, once per device (Eligibility).
 */

const PRESETS = [5, 50, 100] as const;
export const MIN_SPEND = 1;
export const MAX_SPEND = 25_000;
const DEBOUNCE_MS = 350;

const usd = (x: number) => `$${x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const shares = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: x < 100 ? 2 : 0 });

/** Why an amount cannot be bought, or null. */
/**
 * The average price against World's top ask. World's AMM can fill under the
 * ask, so the difference is named both ways, never as "-0.0%".
 */
function vsTop(v: number): string {
  const p = Math.round(v * 1000) / 10;
  return p === 0 ? "at the top ask" : p > 0 ? `+${p.toFixed(1)}% over the top ask` : `${Math.abs(p).toFixed(1)}% under the top ask`;
}

export function amountProblem(raw: string, balance: number | null): string | null {
  if (!raw.trim()) return "Enter an amount.";
  const v = Number(raw);
  if (!Number.isFinite(v) || v <= 0) return "Enter an amount in dollars.";
  if (v < MIN_SPEND) return `The smallest order is ${usd(MIN_SPEND)}.`;
  if (v > MAX_SPEND) return `Brace takes up to ${usd(MAX_SPEND)} per order.`;
  if (balance !== null && v > balance + 1e-9) return `That is more than the ${usd(balance)} USDC in your wallet.`;
  return null;
}

function useUsdcBalance(address: string | null): number | null {
  const [bal, setBal] = useState<{ owner: string; usdc: number } | null>(null);
  useEffect(() => {
    if (!address) return;
    const ac = new AbortController();
    fetch(`/api/trade/balance?owner=${encodeURIComponent(address)}`, { signal: ac.signal, cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as { usdc?: number };
        if (r.ok && typeof j.usdc === "number") setBal({ owner: address, usdc: j.usdc });
      })
      .catch(() => {});
    return () => ac.abort();
  }, [address]);
  return bal && bal.owner === address ? bal.usdc : null;
}

function useHoldings(address: string | null, ticker: string, on: boolean): { state: "idle" | "loading" | "ok" | "error"; rows: WorldPosition[] } {
  const [st, setSt] = useState<{ key: string; state: "ok" | "error"; rows: WorldPosition[] } | null>(null);
  const key = `${address}:${ticker}`;
  useEffect(() => {
    if (!on || !address) return;
    const ac = new AbortController();
    fetch(`/api/world/positions?wallet=${encodeURIComponent(address)}`, { signal: ac.signal, cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as { positions?: WorldPosition[] };
        if (!r.ok || !Array.isArray(j.positions)) throw new Error("positions");
        setSt({ key, state: "ok", rows: j.positions.filter((p) => p.marketTicker === ticker && p.contracts > 0) });
      })
      .catch(() => {
        if (!ac.signal.aborted) setSt({ key, state: "error", rows: [] });
      });
    return () => ac.abort();
  }, [on, address, ticker, key]);
  if (!on || !address) return { state: "idle", rows: [] };
  if (!st || st.key !== key) return { state: "loading", rows: [] };
  return st;
}

const STEP: Record<string, string> = {
  ordering: "Asking World for the order…",
  signing: "Sign in your wallet…",
  sending: "Sending through World's Lander…",
  confirming: "Confirming on Solana…",
};

export function MarketTicket({
  view,
  outcome,
  setOutcome,
  restricted,
  closed,
  onFilled,
}: {
  view: WorldMarketView;
  outcome: Outcome;
  setOutcome: (o: Outcome) => void;
  /** The server's region answer: prices show, but no buy and no link to World. */
  restricted: string | null;
  closed: boolean;
  onFilled?: () => void;
}) {
  const [mode, setMode] = useState<"buy" | "sell">("buy");
  const [raw, setRaw] = useState("5");
  const [amount, setAmount] = useState(5);
  const [asking, setAsking] = useState(false);
  const wallet = useWallet();
  const address = wallet.status === "connected" ? wallet.address : null;
  const balance = useUsdcBalance(address);
  const holdings = useHoldings(address, view.ticker, mode === "sell");
  const problem = amountProblem(raw, balance);

  // Quote what the trader settles on, not every keystroke.
  useEffect(() => {
    if (problem) return;
    const v = Math.round(Number(raw) * 100) / 100;
    const t = setTimeout(() => setAmount(v), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [raw, problem]);

  const label = outcome === "yes" ? view.yesLabel : view.noLabel;
  const ask = outcome === "yes" ? view.yesAsk : view.noAsk;
  const bid = outcome === "yes" ? view.yesBid : view.noBid;
  const buyable = !restricted && !closed && mode === "buy" && (view.kind === "round" || !!view.braceEventId);

  const args: WorldCoverArgs | null = useMemo(() => {
    if (!buyable) return null;
    if (view.kind === "round" && view.asset && view.windowMin)
      return {
        kind: "updown",
        eventId: `world-${view.asset.toLowerCase()}-${view.windowMin}`,
        side: outcome === "yes" ? "long" : "short",
        symbol: view.asset,
        market: view.ticker,
        payoutUsd: amount,
        spendUsd: amount,
        slippageBps: 100,
      };
    if (view.braceEventId)
      return { kind: "hedge", eventId: view.braceEventId, side: "long", market: view.ticker, outcome, payoutUsd: amount, spendUsd: amount, slippageBps: 100 };
    return null;
  }, [buyable, view.kind, view.asset, view.windowMin, view.ticker, view.braceEventId, outcome, amount]);

  const cover = useWorldCover(args);
  const buy = useWorldBuy(args, cover.market, onFilled);
  const q = cover.result?.state === "ok" ? cover.result : null;
  const refusal = cover.result && cover.result.state !== "ok" ? cover.result : null;
  // The quote answers the amount on screen only once the debounce has caught up.
  const current = !!q && !problem && Math.abs(Number(raw) - amount) < 0.005 && q.side === outcome;
  const pending = !problem && !current;
  const estShares = !problem && ask ? Number(raw) / ask : null;
  const impactVsTop = q && ask ? (q.price - ask) / ask : null;
  const ctaRef = useRef<HTMLButtonElement>(null);

  const presetActive = (v: number) => Number(raw) === v;
  const max = balance !== null ? Math.min(MAX_SPEND, Math.floor(balance * 100) / 100) : null;

  return (
    <section className={m.ticket} aria-label={`Trade ${view.title}`} data-testid="world-market-ticket">
      <div className={m.sides} role="tablist" aria-label="Buy or sell">
        {(["buy", "sell"] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => setMode(k)}>
            {k === "buy" ? "Buy" : "Sell"}
          </button>
        ))}
      </div>

      <div className={m.picks} role="group" aria-label="Outcome">
        {(["yes", "no"] as const).map((o) => {
          const px = mode === "buy" ? (o === "yes" ? view.yesAsk : view.noAsk) : o === "yes" ? view.yesBid : view.noBid;
          return (
            <button
              key={o}
              type="button"
              className={m.pick}
              data-o={o}
              aria-pressed={outcome === o}
              onClick={() => setOutcome(o)}
              data-testid={`world-pick-${o}`}
            >
              <span>{o === "yes" ? view.yesLabel : view.noLabel}</span>
              <span>{cents(px)}</span>
            </button>
          );
        })}
      </div>

      {mode === "sell" ? (
        <SellPanel view={view} outcome={outcome} label={label} bid={bid} address={address} holdings={holdings} restricted={restricted} />
      ) : (
        <>
          <div className={m.amount}>
            <label className={m.amountRow} data-bad={problem && raw.trim() ? "" : undefined}>
              <span className={m.amountLabel}>Amount</span>
              <input
                className={m.amountInput}
                inputMode="decimal"
                aria-label="Amount in US dollars"
                aria-invalid={!!problem}
                aria-describedby="wm-amount-hint"
                value={`$${raw}`}
                onChange={(e) => setRaw(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 9))}
                data-testid="world-amount"
              />
            </label>
            <div className={m.presets} role="group" aria-label="Preset amounts">
              {PRESETS.map((v) => (
                <button key={v} type="button" className={m.preset} aria-pressed={presetActive(v)} onClick={() => setRaw(String(v))}>
                  ${v}
                </button>
              ))}
              <button
                type="button"
                className={m.preset}
                aria-pressed={max !== null && presetActive(max)}
                disabled={max === null || max < MIN_SPEND}
                title={address ? (balance === null ? "Reading your USDC…" : `${usd(balance)} USDC in your wallet`) : "Connect a wallet to use Max"}
                onClick={() => max !== null && setRaw(String(max))}
              >
                Max
              </button>
              <button type="button" className={m.preset} onClick={() => setRaw("")} aria-label="Clear the amount">
                Clear
              </button>
            </div>
            <p id="wm-amount-hint" className={m.hint} data-bad={problem && raw.trim() ? "" : undefined} role={problem && raw.trim() ? "alert" : undefined}>
              {problem && raw.trim() ? problem : address && balance !== null ? `${usd(balance)} USDC in your wallet` : " "}
            </p>
          </div>

          <dl className={m.sum} aria-live="polite" data-testid="world-ticket-sum">
            <div>
              <dt>Shares</dt>
              <dd className="num">{current && q ? shares(q.contracts) : estShares !== null ? `≈ ${shares(estShares)}` : "—"}</dd>
            </div>
            <div>
              <dt>Average price</dt>
              <dd className="num">{current && q ? `${(q.price * 100).toFixed(1)}¢` : ask !== null ? `${cents(ask)} top of book` : "—"}</dd>
            </div>
            <div>
              <dt>Fees</dt>
              <dd>{current && q ? "Included in price" : "—"}</dd>
            </div>
            <div>
              <dt>Price impact</dt>
              <dd className="num">
                {current && q ? `${impactVsTop !== null ? `${vsTop(impactVsTop)} · ` : ""}${q.priceImpactPct.toFixed(2)}% route` : "—"}
              </dd>
            </div>
            <div>
              <dt>Slippage limit</dt>
              <dd className="num">{((q?.slippageBps ?? 100) / 100).toFixed(1)}%</dd>
            </div>
            <div className={m.win}>
              <dt>To win if {label}</dt>
              <dd className="num" data-testid="world-to-win">
                {current && q ? usd(q.getUsd) : estShares !== null ? `≈ ${usd(estShares)}` : "—"}
              </dd>
            </div>
          </dl>

          {asking && q?.needsAttest ? (
            <Eligibility
              autoFocus
              onDone={() => {
                setAsking(false);
                cover.refresh();
                requestAnimationFrame(() => ctaRef.current?.focus());
              }}
            />
          ) : null}

          <Cta
            ctaRef={ctaRef}
            view={view}
            label={label}
            restricted={restricted}
            closed={closed}
            problem={problem}
            pending={pending || cover.loading}
            stale={cover.stale}
            q={q}
            refusal={refusal}
            address={address}
            buy={buy}
            onAsk={() => setAsking(true)}
            asking={asking}
          />

          <p className={m.status} role="status" aria-live="polite">
            {STEP[buy.phase.step] ? (
              <span>{STEP[buy.phase.step]}</span>
            ) : buy.phase.step === "done" ? (
              <span className={m.good}>
                Bought on World.{" "}
                <a className="link" href={buy.phase.explorer} target="_blank" rel="noreferrer">
                  Solscan ↗
                </a>
              </span>
            ) : buy.phase.step === "failed" || buy.phase.step === "unsure" ? (
              <span className={m.bad}>
                {buy.phase.message}{" "}
                {buy.phase.explorer ? (
                  <a className="link" href={buy.phase.explorer} target="_blank" rel="noreferrer">
                    Solscan ↗
                  </a>
                ) : null}
              </span>
            ) : refusal && !restricted ? (
              <span className={m.faint}>{refusal.reason}</span>
            ) : current && q ? (
              <span className={m.faint}>{cover.stale ? "Re-quoting…" : `World quote, ${cover.age}s old · refreshes every 5 s`}</span>
            ) : null}
          </p>
        </>
      )}

      <p className={m.fine}>
        {view.kind === "round"
          ? "Each winning share pays $1, settled on Chainlink's 60-second average at the close. Paid in USDC from your wallet; World routes it through its CASH token and redeems winners automatically."
          : "Each winning share pays $1 when World settles the outcome. Paid in USDC from your wallet; World routes it through its CASH token."}{" "}
        World quotes fees inside the price; there is no separate charge.
      </p>
    </section>
  );
}

function Cta({
  ctaRef,
  view,
  label,
  restricted,
  closed,
  problem,
  pending,
  stale,
  q,
  refusal,
  address,
  buy,
  onAsk,
  asking,
}: {
  ctaRef: React.RefObject<HTMLButtonElement | null>;
  view: WorldMarketView;
  label: string;
  restricted: string | null;
  closed: boolean;
  problem: string | null;
  pending: boolean;
  stale: boolean;
  q: WorldCoverQuote | null;
  refusal: WorldCoverRefusal | null;
  address: string | null;
  buy: ReturnType<typeof useWorldBuy>;
  onAsk: () => void;
  asking: boolean;
}) {
  const btn = (text: string, opts: { disabled?: boolean; onClick?: () => void } = {}) => (
    <button ref={ctaRef} className={`btn btn-primary ${m.cta}`} type="button" disabled={opts.disabled} onClick={opts.onClick} data-testid="world-execute">
      {text}
    </button>
  );
  if (restricted)
    return (
      <p className={m.status} role="note">
        {restricted}
      </p>
    );
  if (closed) return btn("Round closed", { disabled: true });
  if (view.kind === "event" && !view.braceEventId) return btn("Quote only", { disabled: true });
  if (buy.phase.step === "unsure") {
    if (buy.phase.signature) return btn("Check the send again", { onClick: buy.recheck });
    return btn(buy.phase.held ? "Waiting for the send to expire…" : "Buy again", { disabled: buy.phase.held, onClick: buy.reset });
  }
  if (refusal?.state === "unavailable") {
    return refusal.fallback ? (
      <a className={`btn btn-primary ${m.cta}`} href={refusal.fallback.url} target="_blank" rel="noreferrer" data-testid="world-execute">
        {refusal.fallback.label} ↗
      </a>
    ) : (
      btn("World quotes are off here", { disabled: true })
    );
  }
  if (!address) return <div className={m.ctaWallet}>
          <WalletMenu label="Connect wallet" />
        </div>;
  if (problem) return btn(problem === "Enter an amount." ? "Enter an amount" : "Check the amount", { disabled: true });
  if (buy.busy) return btn("Working…", { disabled: true });
  if (!q) return btn(pending ? "Quoting…" : (refusal?.reason ? "Not available" : "Quoting…"), { disabled: true });
  const text = `${signAgain(buy.phase) ? "Sign again" : `Buy ${label}`} · ${usd(q.payUsd)}`;
  if (q.needsAttest) return btn(text, { disabled: asking, onClick: onAsk });
  if (!q.executable) return btn(q.blockedReason ?? "Not available here", { disabled: true });
  return btn(stale || pending ? "Re-quoting…" : text, {
    disabled: stale || pending,
    onClick: () => void buy.buy(address, { payUsd: q.payUsd, getUsd: q.getUsd, marketTicker: q.marketTicker }),
  });
}

function SellPanel({
  view,
  outcome,
  label,
  bid,
  address,
  holdings,
  restricted,
}: {
  view: WorldMarketView;
  outcome: Outcome;
  label: string;
  bid: number | null;
  address: string | null;
  holdings: ReturnType<typeof useHoldings>;
  restricted: string | null;
}) {
  if (!address)
    return (
      <div className={m.amount}>
        <p className={m.hint}>Connect the wallet that holds the shares to see what they would fetch.</p>
        <div className={m.ctaWallet}>
          <WalletMenu label="Connect wallet" />
        </div>
      </div>
    );
  const held = holdings.rows.filter((p) => p.outcome === outcome);
  const contracts = held.reduce((s, p) => s + p.contracts, 0);
  return (
    <div className={m.amount} data-testid="world-sell">
      <dl className={m.sum}>
        <div>
          <dt>You hold</dt>
          <dd className="num">{holdings.state === "loading" ? "Reading…" : holdings.state === "error" ? "Could not read" : `${shares(contracts)} ${label}`}</dd>
        </div>
        <div>
          <dt>Best bid</dt>
          <dd className="num">{cents(bid)}</dd>
        </div>
        <div className={m.win}>
          <dt>Worth at the bid</dt>
          <dd className="num">{bid !== null && contracts > 0 ? usd(contracts * bid) : "—"}</dd>
        </div>
      </dl>
      <p className={m.fine}>
        Selling back to World before the close happens on World for now: Brace builds buys, not sells. Holding to the close needs nothing: World redeems winners automatically.
      </p>
      {restricted ? null : (
        <a className={`btn ${m.cta}`} href={view.url} target="_blank" rel="noreferrer" aria-disabled={contracts <= 0}>
          {contracts > 0 ? `Sell ${label} on World ↗` : "Open on World ↗"}
        </a>
      )}
    </div>
  );
}
