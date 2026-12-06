"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { compactUsd, px, relTime, usd } from "@/lib/terminal/format";
import { ticketIntent, ticketPreview } from "@/lib/terminal/preview";
import { bandOf, oddsByEvent, riskSummary } from "@/lib/terminal/risk";
import { useSlice } from "@/lib/terminal/store";
import { lotStep, previewTicket, roundLots, triggerErrors, type MarginMode, type TicketAccount } from "@/lib/terminal/ticket";
import type { BuildRequest } from "@/lib/trade/types";
import type { Side } from "@/lib/types";
import { fmtLev, fmtProb } from "../../_lib/format";
import { ladderSteps, sameLev } from "../_lib/heat";
import { useTerminal } from "./context";
import { RiskCard } from "./RiskCard";
import { SignInCta } from "./SignInCta";
import { useNow } from "./useNow";
import o from "./order.module.css";

type Kind = "market" | "limit" | "stop";
type Unit = "usd" | "base";

const SLIPPAGE = [10, 50, 100] as const;
const PCTS = [10, 25, 50, 75, 100] as const;

/**
 * The order ticket. Everything shown is computed locally as the trader types
 * (size, margin, fees, liquidation price, and the modeled odds that this
 * position liquidates through the next scheduled release); the transaction is
 * then built and simulated server-side and shown in full before any signature.
 */
export function OrderTicket() {
  const { symbol, spec, data, events, market, account, authority, dp, transact, funds, ticketPrice } = useTerminal();
  const ids = useId();
  const mark = useSlice(market.tick, (t) => (t.mark ? Number(t.mark.toPrecision(6)) : null));
  const status = useSlice(account.status);
  const acct = status.phase === "ready" ? status.data : status.phase === "error" ? status.last : null;
  const now = useNow(60_000);

  const isolatedOnly = spec.isolatedOnly;
  const [side, setSide] = useState<Side>("long");
  const [mode, setMode] = useState<MarginMode>(isolatedOnly ? "isolated" : "cross");
  const [lev, setLev] = useState(() => Math.min(10, spec.maxLeverage));
  const [kind, setKind] = useState<Kind>("market");
  const [priceStr, setPriceStr] = useState("");
  const [sizeStr, setSizeStr] = useState("");
  const [unit, setUnit] = useState<Unit>("usd");
  const [reduceOnly, setReduceOnly] = useState(false);
  const [postOnly, setPostOnly] = useState(false);
  const [tpsl, setTpsl] = useState(false);
  const [tpStr, setTpStr] = useState("");
  const [slStr, setSlStr] = useState("");
  const [slip, setSlip] = useState(50);

  // A click on the book or tape prices a limit order (adjusting state during render, not in an effect).
  const [seenPick, setSeenPick] = useState<number | null>(null);
  if (ticketPrice !== null && ticketPrice !== seenPick) {
    setSeenPick(ticketPrice);
    setKind((k) => (k === "stop" ? k : "limit"));
    setPriceStr(String(Number(ticketPrice.toFixed(dp))));
  }
  // New market: reset what does not carry over.
  const [seenSym, setSeenSym] = useState(symbol);
  if (seenSym !== symbol) {
    setSeenSym(symbol);
    setPriceStr("");
    setSizeStr("");
    setTpStr("");
    setSlStr("");
    setMode(isolatedOnly ? "isolated" : "cross");
    setLev((l) => Math.min(l, spec.maxLeverage));
  }

  const price = num(priceStr);
  const entryRef = kind === "limit" && price ? price : mark ?? 0;
  const rawSize = unit === "base" ? num(sizeStr) ?? 0 : entryRef > 0 ? (num(sizeStr) ?? 0) / entryRef : 0;

  const existingCross = acct?.account.positions.find((p) => p.symbol === symbol && p.subaccountIndex === 0) ?? null;
  const anyPosition = acct?.account.positions.find((p) => p.symbol === symbol) ?? null;

  const pv = useMemo(() => {
    if (!mark) return null;
    const ticketAcct: TicketAccount | null = acct
      ? {
          equity: acct.equity,
          available: acct.available,
          maintenanceMargin: acct.maintenanceMargin,
          existing: existingCross ? { side: existingCross.side, size: existingCross.size, maintenanceRate: existingCross.maintenanceRate } : null,
        }
      : null;
    return previewTicket(
      { side, mode, leverage: lev, orderType: kind === "limit" ? "limit" : "market", price, mark, size: rawSize, reduceOnly: mode === "cross" && reduceOnly, postOnly: kind === "limit" && postOnly },
      spec,
      ticketAcct,
      symbol,
    );
  }, [side, mode, lev, kind, price, mark, rawSize, reduceOnly, postOnly, spec, acct, existingCross, symbol]);

  const tp = tpsl ? num(tpStr) : null;
  const sl = tpsl ? num(slStr) : null;
  const trigErr = pv?.position && tpsl ? triggerErrors(pv.position.side, pv.entry, tp, sl, pv.liq) : [];

  const position = pv?.position ?? null;
  const assetClass = data.row.assetClass;
  // Live vol (Phoenix EWMA) when the page had it, else config vol, labelled on the card.
  const vol = data.vol;
  const risk = useMemo(() => (position ? riskSummary(position, assetClass, events, now, vol) : null), [position, assetClass, events, now, vol]);

  // Before a size is entered: the next release against this side at each leverage step, so the
  // ticket's spare height carries the event risk instead of nothing. An isolated position's
  // liquidation distance does not depend on the price, so a coarse reference keeps this off the tick.
  // Priced as the event deck's heat table prices it (config vol), so the two never disagree on screen.
  const idle = kind !== "stop" && !(pv && pv.size > 0);
  const refMark = mark ? Number(mark.toPrecision(2)) : 0;
  const nextRisk = useMemo(() => {
    if (!idle || !(refMark > 0)) return null;
    const rows = ladderSteps(spec.maxLeverage, lev).map((l) => {
      const pos = previewTicket(
        { side, mode: "isolated", leverage: l, orderType: "market", price: null, mark: refMark, size: 10_000 / refMark, reduceOnly: false, postOnly: false },
        spec,
        null,
        symbol,
      ).position;
      const first = pos ? oddsByEvent(pos, assetClass, events, now, 1)[0] : undefined;
      return { lev: l, odds: first?.withEvent ?? null, event: first?.event ?? null };
    });
    const event = rows.find((r) => r.event)?.event ?? null;
    return event ? { rows, event, top: Math.max(0.0001, ...rows.map((r) => r.odds ?? 0)) } : null;
  }, [idle, refMark, spec, lev, side, symbol, assetClass, events, now]);

  // Draw what this order would do on the chart.
  useEffect(() => {
    if (kind === "stop" || !pv || pv.size === 0) {
      ticketPreview.set(null);
      return;
    }
    ticketPreview.set({
      symbol,
      side,
      price: kind === "limit" ? price : null,
      liq: pv.liq,
      takeProfit: tp,
      stopLoss: sl,
    });
  }, [symbol, side, kind, price, pv, tp, sl]);
  useEffect(() => () => ticketPreview.set(null), []);
  // The event deck prices this side and leverage through every upcoming event.
  useEffect(() => ticketIntent.set({ symbol, side, leverage: lev }), [symbol, side, lev]);

  const setPct = (pct: number) => {
    if (!mark) return;
    const base = acct?.available ?? 0;
    if (reduceOnly && existingCross) {
      const s = roundLots((existingCross.size * pct) / 100, spec);
      setSizeStr(unit === "base" ? String(s) : (s * entryRef).toFixed(2));
      return;
    }
    if (!base) return;
    const notional = (base * lev * pct) / 100 / (1 + lev * spec.takerFee);
    const s = roundLots(notional / entryRef, spec);
    setSizeStr(unit === "base" ? String(s) : (s * entryRef).toFixed(2));
  };

  const flipUnit = () => {
    const v = num(sizeStr);
    if (v && entryRef > 0) setSizeStr(unit === "usd" ? String(roundLots(v / entryRef, spec)) : (v * entryRef).toFixed(2));
    setUnit((u) => (u === "usd" ? "base" : "usd"));
  };

  // ---------- primary action ----------
  let cta: { label: string; onClick: () => void; disabled?: boolean; tone: "buy" | "sell" | "neutral" };
  const tone = side === "long" ? "buy" : "sell";
  const st = acct?.state;
  if (!authority) cta = { label: "", onClick: () => undefined, tone: "neutral" };
  else if (status.phase === "loading") cta = { label: "Loading your Phoenix account…", onClick: () => undefined, disabled: true, tone: "neutral" };
  else if (st === "missing" || st === "uninitialized")
    cta = {
      label: "Activate Phoenix account",
      onClick: () => transact({ req: { action: "activate", authority }, title: "Activate your Phoenix account", signLabel: "Sign and activate" }),
      tone: "neutral",
    };
  else if (st === "frozen") cta = { label: "Account frozen by Phoenix", onClick: () => undefined, disabled: true, tone: "neutral" };
  else if (acct && acct.equity < 0.01 && kind !== "stop") cta = { label: "Deposit USDC to trade", onClick: () => funds("deposit"), tone: "neutral" };
  else if (kind === "stop") {
    const p = anyPosition;
    const errs = p ? triggerErrors(p.side, p.markPrice, num(tpStr), num(slStr), p.phoenixLiquidationPrice) : [];
    cta = {
      label: p ? "Review TP / SL" : `No open ${symbol} position`,
      disabled: !p || errs.length > 0 || (num(tpStr) === null && num(slStr) === null),
      tone: "neutral",
      onClick: () => {
        if (!p) return;
        transact({
          req: { action: "tpsl", authority, symbol, subaccountIndex: p.subaccountIndex, positionSide: p.side, takeProfit: num(tpStr), stopLoss: num(slStr) },
          title: `Set TP / SL on ${symbol} ${p.side}`,
        });
      },
    };
  } else {
    const errs = [...(pv?.errors ?? []), ...trigErr];
    const verb = side === "long" ? (reduceOnly ? "Buy" : "Long") : reduceOnly ? "Sell" : "Short";
    cta = {
      label: pv && pv.size > 0 ? `Review ${verb} ${pv.size} ${symbol}` : `${verb} ${symbol}`,
      disabled: !pv || pv.size === 0 || errs.length > 0 || (st === "reduceOnly" && !reduceOnly),
      tone,
      onClick: () => {
        if (!pv) return;
        const req: BuildRequest = {
          action: "order",
          authority,
          symbol,
          subaccountIndex: 0,
          side: side === "long" ? "buy" : "sell",
          size: pv.size,
          reduceOnly: mode === "cross" && reduceOnly,
          slippageBps: slip,
          orderType: kind === "limit" ? "limit" : "market",
          ...(kind === "limit" ? { price: price!, postOnly } : {}),
          ...(mode === "isolated" ? { isolatedCollateral: Math.ceil(pv.margin * 100) / 100 } : {}),
          ...(tpsl && (tp || sl) ? { takeProfit: tp, stopLoss: sl } : {}),
        };
        transact({ req, title: `${verb} ${pv.size} ${symbol}${kind === "limit" ? ` at ${px(price, dp)}` : ""}` });
      },
    };
  }

  const levMax = pv?.maxLeverage ?? spec.maxLeverage;

  return (
    <div className={o.ticket}>
      <div className={o.sides} role="radiogroup" aria-label="Direction">
        <button type="button" role="radio" aria-checked={side === "long"} data-side="long" onClick={() => setSide("long")}>
          Buy / Long
        </button>
        <button type="button" role="radio" aria-checked={side === "short"} data-side="short" onClick={() => setSide("short")}>
          Sell / Short
        </button>
      </div>

      <div className={o.row2}>
        <div className={o.seg} role="radiogroup" aria-label="Margin mode">
          {(["cross", "isolated"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              disabled={m === "cross" && isolatedOnly}
              onClick={() => setMode(m)}
              title={m === "cross" ? "Share margin with your other cross positions" : "Ring-fence this position's margin"}
            >
              {m === "cross" ? "Cross" : "Isolated"}
            </button>
          ))}
        </div>
        <label className={o.levBox}>
          <span className="sr-only">Leverage</span>
          <input
            type="number"
            min={1}
            max={spec.maxLeverage}
            step={1}
            value={lev}
            onChange={(e) => setLev(clamp(Math.round(Number(e.target.value) || 1), 1, spec.maxLeverage))}
          />
          <span>x</span>
        </label>
      </div>
      <input
        className={o.slider}
        type="range"
        min={1}
        max={spec.maxLeverage}
        step={1}
        value={lev}
        onChange={(e) => setLev(Number(e.target.value))}
        aria-label={`Leverage, up to ${spec.maxLeverage}x`}
        style={{ "--fill": `${((lev - 1) / Math.max(1, spec.maxLeverage - 1)) * 100}%` } as React.CSSProperties}
      />

      <div className={o.kinds} role="tablist" aria-label="Order type">
        {(["market", "limit", "stop"] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)}>
            {k === "market" ? "Market" : k === "limit" ? "Limit" : "Stop / TP-SL"}
          </button>
        ))}
      </div>

      {kind === "stop" ? (
        <StopPanel tpStr={tpStr} slStr={slStr} setTp={setTpStr} setSl={setSlStr} />
      ) : (
        <>
          <div className={o.balance}>
            <span>Available</span>
            <b>{acct ? usd(acct.available) : authority ? "—" : "Sign in"}</b>
          </div>

          {kind === "limit" ? (
            <label className={o.field} htmlFor={`${ids}-px`}>
              <span>Price</span>
              <input id={`${ids}-px`} aria-label="Limit price" inputMode="decimal" placeholder={px(mark, dp)} value={priceStr} onChange={(e) => setPriceStr(clean(e.target.value))} />
              <button type="button" className={o.inlineBtn} onClick={() => mark && setPriceStr(String(Number(mark.toFixed(dp))))}>
                Mark
              </button>
            </label>
          ) : null}

          <label className={o.field} htmlFor={`${ids}-sz`}>
            <span>Size</span>
            <input id={`${ids}-sz`} aria-label={`Order size in ${unit === "usd" ? "USD" : symbol}`} inputMode="decimal" placeholder="0.00" value={sizeStr} onChange={(e) => setSizeStr(clean(e.target.value))} />
            <button type="button" className={o.inlineBtn} onClick={flipUnit} title="Enter size in USD or base">
              {unit === "usd" ? "USD" : symbol} ⇄
            </button>
          </label>
          <div className={o.pcts}>
            {PCTS.map((p) => (
              <button key={p} type="button" onClick={() => setPct(p)} disabled={!acct}>
                {p}%
              </button>
            ))}
          </div>
          {pv && pv.size > 0 ? (
            <p className={o.conv}>
              = {pv.size} {symbol} · {usd(pv.notional)} · lot {lotStep(spec)}
            </p>
          ) : null}

          <div className={o.checks}>
            {mode === "cross" ? (
              <label>
                <input type="checkbox" checked={reduceOnly} onChange={(e) => setReduceOnly(e.target.checked)} /> Reduce only
              </label>
            ) : null}
            {kind === "limit" ? (
              <label>
                <input type="checkbox" checked={postOnly} onChange={(e) => setPostOnly(e.target.checked)} /> Post only
              </label>
            ) : null}
            <label>
              <input type="checkbox" checked={tpsl} onChange={(e) => setTpsl(e.target.checked)} /> TP / SL
            </label>
          </div>

          {tpsl ? (
            <div className={o.tpsl}>
              <TriggerField label="Take profit" value={tpStr} onChange={setTpStr} entry={pv?.entry ?? null} side={side} kind="tp" dp={dp} />
              <TriggerField label="Stop loss" value={slStr} onChange={setSlStr} entry={pv?.entry ?? null} side={side} kind="sl" dp={dp} />
            </div>
          ) : null}

          {kind === "market" ? (
            <div className={o.slip}>
              <span>Max slippage</span>
              <div className={o.segSm}>
                {SLIPPAGE.map((b) => (
                  <button key={b} type="button" aria-pressed={slip === b} onClick={() => setSlip(b)}>
                    {b / 100}%
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </>
      )}

      {kind !== "stop" && pv && pv.size > 0 ? (
        risk?.next && risk.hold ? (
          <RiskCard
            position={position!}
            assetClass={assetClass}
            side={side}
            leverage={lev}
            maxLeverage={levMax}
            mode={mode}
            next={risk.next}
            hold={risk.hold}
            releases={risk.releases}
            worst={risk.worst}
            ladders={data.ladders}
            mark={mark ?? 0}
            vol={vol}
            now={now}
            onLeverage={(l) => setLev(clamp(l, 1, spec.maxLeverage))}
          />
        ) : (
          <section className={o.risk} data-band="calm" aria-label="Liquidation odds of this order">
            <p className={o.riskSub}>No scheduled release moves {symbol} in the next 30 days.</p>
          </section>
        )
      ) : null}

      {nextRisk ? (
        <div className={o.idleWrap}>
          <section className={o.idle} aria-label={`Liquidation odds through ${nextRisk.event.title}, by leverage`}>
            <header className={o.idleHead}>
              <span className={o.riskEyebrow}>Next event · {nextRisk.event.short}</span>
              <span className={o.idleWhen}>{relTime(nextRisk.event.releaseAt, now)}</span>
            </header>
            <p className={o.idleLine}>
              Liq odds for a new {side}, isolated, through the release. Pick a bar to set the leverage.
            </p>
            <div className={o.idleBars}>
              {nextRisk.rows.map((r) => (
                <button
                  key={r.lev}
                  type="button"
                  aria-pressed={sameLev(r.lev, lev)}
                  data-band={r.odds === null ? undefined : bandOf(r.odds)}
                  onClick={() => setLev(clamp(Math.round(r.lev), 1, spec.maxLeverage))}
                  title={`Set leverage to ${fmtLev(r.lev)}`}
                >
                  <span className={o.idleFig}>{r.odds === null ? "—" : fmtProb(r.odds)}</span>
                  <span className={o.idleBar} aria-hidden="true">
                    <i style={{ height: `${Math.max(4, Math.round(((r.odds ?? 0) / nextRisk.top) * 100))}%` }} />
                  </span>
                  <span className={o.idleLev}>{fmtLev(r.lev)}</span>
                </button>
              ))}
            </div>
          </section>
        </div>
      ) : (
        <div className={o.grow} />
      )}

      {kind !== "stop" ? (
        <dl className={o.summary}>
          <Row k="Order value" v={pv && pv.size > 0 ? usd(pv.notional) : "—"} />
          <Row k={mode === "isolated" ? "Isolated margin" : "Margin required"} v={pv && pv.size > 0 ? usd(pv.margin) : "—"} />
          <Row k="Est. liquidation" v={pv?.liq ? px(pv.liq, dp) : "—"} tone={pv?.liq ? "warn" : undefined} />
          <Row k={`Fee (${((pv?.feeRate ?? spec.takerFee) * 100).toFixed(3)}%)`} v={pv && pv.size > 0 ? usd(pv.fee) : "—"} />
          <Row k={`Max at this size`} v={`${levMax}x`} />
        </dl>
      ) : null}

      {[...(pv?.errors ?? []), ...trigErr].slice(0, 2).map((e) => (
        <p key={e} className={o.err} role="alert">
          {e}
        </p>
      ))}
      {(pv?.warnings ?? []).slice(0, 1).map((w) => (
        <p key={w} className={o.warn}>
          {w}
        </p>
      ))}

      {authority ? (
        <button type="button" className={o.cta} data-tone={cta.tone} onClick={cta.onClick} disabled={cta.disabled}>
          {cta.label}
        </button>
      ) : (
        <SignInCta className={o.cta} />
      )}
      <p className={o.fine}>
        Built and simulated on Solana mainnet before you sign. Your wallet signs; Brace never holds keys.
        {data.row.oiUsd ? ` OI ${compactUsd(data.row.oiUsd)}.` : ""}
      </p>
    </div>
  );
}

function StopPanel({ tpStr, slStr, setTp, setSl }: { tpStr: string; slStr: string; setTp: (v: string) => void; setSl: (v: string) => void }) {
  const { symbol, account, dp } = useTerminal();
  const status = useSlice(account.status);
  const acct = status.phase === "ready" ? status.data : null;
  const p = acct?.account.positions.find((q) => q.symbol === symbol) ?? null;
  const cur = p ? acct?.triggers[`${p.symbol}:${p.subaccountIndex}`] : undefined;
  if (!p) {
    return (
      <p className={o.note}>
        Stops on Phoenix are take-profit and stop-loss triggers on an open position. Open a {symbol} position first, or tick “TP / SL” on a market or limit
        order to attach them as it fills.
      </p>
    );
  }
  return (
    <div className={o.stop}>
      <p className={o.note}>
        {p.side === "long" ? "Long" : "Short"} {p.size} {symbol} @ {px(p.entryPrice, dp)} · {p.marginMode}
        {p.phoenixLiquidationPrice ? ` · liq ${px(p.phoenixLiquidationPrice, dp)}` : ""}
      </p>
      <div className={o.tpsl}>
        <TriggerField label="Take profit" value={tpStr} onChange={setTp} entry={p.markPrice} side={p.side} kind="tp" dp={dp} current={cur?.takeProfit ?? null} />
        <TriggerField label="Stop loss" value={slStr} onChange={setSl} entry={p.markPrice} side={p.side} kind="sl" dp={dp} current={cur?.stopLoss ?? null} />
      </div>
      <p className={o.fine}>Triggers close the whole position at market when the mark crosses them, with up to 1% slippage.</p>
    </div>
  );
}

function TriggerField({
  label,
  value,
  onChange,
  entry,
  side,
  kind,
  dp,
  current,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  entry: number | null;
  side: Side;
  kind: "tp" | "sl";
  dp: number;
  current?: number | null;
}) {
  const id = useId();
  const v = num(value);
  const move = v && entry ? (v / entry - 1) * (side === "long" ? 1 : -1) : null;
  const quick = kind === "tp" ? [0.02, 0.05, 0.1] : [0.01, 0.02, 0.05];
  return (
    <div className={o.trig}>
      <label className={o.field} htmlFor={id}>
        <span>{label}</span>
        <input id={id} inputMode="decimal" placeholder={current ? px(current, dp) : "Price"} value={value} onChange={(e) => onChange(clean(e.target.value))} />
        <span className={o.movePct} data-dir={move === null ? undefined : move >= 0 ? "up" : "down"}>
          {move === null ? "" : `${move >= 0 ? "+" : "−"}${Math.abs(move * 100).toFixed(1)}%`}
        </span>
      </label>
      <div className={o.quick}>
        {quick.map((q) => (
          <button
            key={q}
            type="button"
            disabled={!entry}
            onClick={() => {
              if (!entry) return;
              const dir = (kind === "tp" ? 1 : -1) * (side === "long" ? 1 : -1);
              onChange(String(Number((entry * (1 + dir * q)).toFixed(dp))));
            }}
          >
            {kind === "tp" ? "+" : "−"}
            {q * 100}%
          </button>
        ))}
        {current ? <span className={o.cur}>now {px(current, dp)}</span> : null}
      </div>
    </div>
  );
}

function Row({ k, v, tone }: { k: string; v: string; tone?: "warn" }) {
  return (
    <div>
      <dt>{k}</dt>
      <dd data-tone={tone}>{v}</dd>
    </div>
  );
}

function num(s: string): number | null {
  const v = Number(s.replace(/,/g, ""));
  return s.trim() && Number.isFinite(v) && v > 0 ? v : null;
}
function clean(s: string): string {
  return s.replace(/[^0-9.,]/g, "");
}
function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}
