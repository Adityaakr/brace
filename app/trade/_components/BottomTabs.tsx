"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { OpenOrder, TerminalAccount } from "@/lib/terminal/account";
import { dayTime, priceDecimals, px, qty, shortSig, signedPct, signedUsd, usd } from "@/lib/terminal/format";
import { fetchHistory, type FillRow, type FundingRow, type HistoryKind, type HistoryRow, type OrderRow, type CollateralRow } from "@/lib/terminal/history";
import { bandOf, leverageForHold, riskSummary } from "@/lib/terminal/risk";
import { useSlice } from "@/lib/terminal/store";
import type { AssetClass, Position } from "@/lib/types";
import { BAND_LABEL, fmtProb } from "../../_lib/format";
import { useTerminal } from "./context";
import { SignInCta } from "./SignInCta";
import { useNow } from "./useNow";
import { VirtualRows } from "./VirtualRows";
import t from "./terminal.module.css";
import g from "./tables.module.css";

type Tab = "positions" | "open" | HistoryKind;

const TABS: { key: Tab; label: string }[] = [
  { key: "positions", label: "Positions" },
  { key: "open", label: "Open orders" },
  { key: "trades", label: "Trade history" },
  { key: "orders", label: "Order history" },
  { key: "funding", label: "Funding" },
  { key: "collateral", label: "Deposits & withdrawals" },
];

/** Positions, resting orders and history: every row actionable, every action simulated before signing. */
export function BottomTabs() {
  const { account, authority, viewer, symbol } = useTerminal();
  const status = useSlice(account.status);
  const acct = status.phase === "ready" ? status.data : status.phase === "error" ? status.last : null;
  const [tab, setTab] = useState<Tab>("positions");
  const [onlyThis, setOnlyThis] = useState(false);

  const positions = useMemo(() => (acct?.account.positions ?? []).filter((p) => !onlyThis || p.symbol === symbol), [acct, onlyThis, symbol]);
  const orders = useMemo(() => (acct?.orders ?? []).filter((o) => !onlyThis || o.symbol === symbol), [acct, onlyThis, symbol]);

  return (
    <div className={g.wrap}>
      <div className={t.tabs} role="tablist" aria-label="Account activity">
        {TABS.map((x) => (
          <button key={x.key} type="button" role="tab" className={t.tab} aria-selected={tab === x.key} onClick={() => setTab(x.key)}>
            {x.label}
            {x.key === "positions" && acct?.account.positions.length ? <span className={t.count}>{acct.account.positions.length}</span> : null}
            {x.key === "open" && acct?.orders.length ? <span className={t.count}>{acct.orders.length}</span> : null}
          </button>
        ))}
        <label className={g.only}>
          <input type="checkbox" checked={onlyThis} onChange={(e) => setOnlyThis(e.target.checked)} /> {symbol} only
        </label>
      </div>
      {viewer && !authority ? (
        <div className={g.readonly}>
          <span>
            Viewing {viewer.slice(0, 4)}…{viewer.slice(-4)}. Close, reduce and TP/SL are simulated first; connect this wallet to sign them.
          </span>
          <SignInCta className="btn btn-sm btn-primary" label="Sign in" />
        </div>
      ) : null}
      {!viewer ? (
        <div className={t.empty}>
          <p>Sign in to see your positions, orders and history, with the liquidation odds of each position through the next release.</p>
          <SignInCta className="btn btn-sm btn-primary" label="Sign in" />
        </div>
      ) : status.phase === "loading" ? (
        <p className={t.empty}>Reading your Phoenix account…</p>
      ) : tab === "positions" ? (
        <Positions rows={positions} acct={acct} />
      ) : tab === "open" ? (
        <Orders rows={orders} />
      ) : (
        <History key={`${tab}:${viewer}`} kind={tab} authority={viewer} only={onlyThis ? symbol : null} refreshKey={acct?.fetchedAt ?? 0} />
      )}
      {status.phase === "error" ? <p className={g.stale}>{status.message}</p> : null}
    </div>
  );
}

// ---------------- positions ----------------

/** The odds "Fix my odds" accepts through the hold from a positions row (the ticket picks its own). */
const FIX_ACCEPT = 0.05;

function Positions({ rows, acct }: { rows: Position[]; acct: TerminalAccount | null }) {
  const { data, events, market, symbol, specs, transact, neutralize, authority: signer, viewer } = useTerminal();
  // Actions are built for the account's owner; the review asks for its wallet when it is not the one connected.
  const authority = signer ?? viewer;
  const liveMark = useSlice(market.tick, (x) => x.mark);
  const now = useNow(60_000);
  const [tpsl, setTpsl] = useState<Position | null>(null);
  const classes = data.classes;
  if (!rows.length) return <p className={t.empty}>No open positions.</p>;

  const close = (p: Position, frac: number) => {
    if (!authority) return;
    const size = Number((p.size * frac).toPrecision(8));
    transact({
      req: {
        action: "order",
        authority,
        symbol: p.symbol,
        subaccountIndex: p.subaccountIndex,
        side: p.side === "long" ? "sell" : "buy",
        size,
        reduceOnly: true,
        slippageBps: 100,
        orderType: "market",
      },
      title: `${frac === 1 ? "Close" : "Reduce"} ${p.symbol} ${p.side} ${frac === 1 ? "" : `by ${frac * 100}%`}`.trim(),
      signLabel: frac === 1 ? "Sign and close" : "Sign and reduce",
    });
  };

  return (
    <div className={g.scroll}>
      <div className={`${g.head} ${g.pos}`} role="row">
        <span>Market</span>
        <span className={g.r}>Size</span>
        <span className={g.r}>Value</span>
        <span className={g.r}>Entry</span>
        <span className={g.r}>Mark</span>
        <span className={g.r}>Liq. price</span>
        <span className={g.r}>PnL (ROE)</span>
        <span className={g.r}>Margin</span>
        <span>Liq odds to next release</span>
        <span className={g.r}>Actions</span>
      </div>
      {rows.map((p) => {
        const mark = p.symbol === symbol && liveMark ? liveMark : p.markPrice;
        const dp = priceDecimals(mark);
        const pnl = (p.side === "long" ? 1 : -1) * p.size * (mark - p.entryPrice);
        // Cross: the initial margin this position ties up (maintenance / factor), the same figure the portfolio shows.
        const factor = specs.get(p.symbol)?.maintenanceFactor ?? 0.5;
        const margin = p.marginMode === "isolated" ? p.collateral : p.maintenanceRate > 0 ? (p.maintenanceRate * p.notional) / factor : p.notional / Math.max(1, p.leverage);
        const roe = margin > 0 ? pnl / margin : null;
        const tr = acct?.triggers[`${p.symbol}:${p.subaccountIndex}`];
        const cls: AssetClass = classes[p.symbol] ?? "crypto";
        // Live vol for this page's market; config vol (labelled in the ticket) for the rest of the book.
        const risk = riskSummary({ ...p, markPrice: mark }, cls, events, now, p.symbol === symbol ? data.vol : {});
        const nx = risk.next;
        const hold = risk.hold;
        const band = hold ? bandOf(hold.touch) : "calm";
        // "Fix my odds": solved on click only (a hold-through bisection, ~20 ms), never per render.
        const fixable = !!nx && !!hold && hold.touch > FIX_ACCEPT && p.leverage > 1;
        const fixOdds = () => {
          if (!nx) return;
          const fix = leverageForHold(
            { symbol: p.symbol, side: p.side, maintenanceRate: p.maintenanceRate, assetClass: cls, annualVol: p.symbol === symbol ? data.vol.annualVol : undefined },
            nx.event,
            risk.releases,
            Date.now(),
            FIX_ACCEPT,
            specs.get(p.symbol)?.maxLeverage ?? Math.ceil(p.leverage),
          );
          neutralize(p, nx.event.id, fix && fix.leverage < p.leverage ? { leverage: fix.leverage } : undefined);
        };
        return (
          <div key={p.id} className={`${g.row} ${g.pos}`} role="row">
            <span className={g.mkt}>
              <Link href={`/trade/${p.symbol}`} className={g.sym}>
                {p.symbol}
              </Link>
              <span className={p.side === "long" ? t.up : t.down}>
                {p.side === "long" ? "Long" : "Short"} {p.leverage.toFixed(1)}x
              </span>
              <span className={g.tag}>{p.marginMode === "isolated" ? "Iso" : "Cross"}</span>
            </span>
            <span className={g.r}>
              {qty(p.size, p.size >= 100 ? 2 : 4)} {p.symbol}
            </span>
            <span className={g.r}>{usd(p.size * mark)}</span>
            <span className={g.r}>{px(p.entryPrice, dp)}</span>
            <span className={g.r}>{px(mark, dp)}</span>
            <span className={`${g.r} ${g.liq}`}>{p.phoenixLiquidationPrice ? px(p.phoenixLiquidationPrice, dp) : "—"}</span>
            <span className={`${g.r} ${pnl >= 0 ? t.up : t.down}`}>
              {signedUsd(pnl)} <small>({signedPct(roe, 1)})</small>
            </span>
            <span className={g.r}>
              {usd(margin)}
              {tr ? (
                <small className={g.trig}>
                  {tr.takeProfit ? `TP ${px(tr.takeProfit, dp)}` : ""}
                  {tr.takeProfit && tr.stopLoss ? " · " : ""}
                  {tr.stopLoss ? `SL ${px(tr.stopLoss, dp)}` : ""}
                </small>
              ) : null}
            </span>
            <span className={g.risk}>
              {nx ? (
                <button
                  type="button"
                  className={g.riskBtn}
                  data-band={band}
                  onClick={() => neutralize(p, nx.event.id)}
                  title={`Held from now through ${nx.event.short}: ${fmtProb(hold?.touch ?? nx.withEvent)}. In the release window alone: ${fmtProb(nx.withEvent)}. Neutralize this position before the release.`}
                >
                  <b>{fmtProb(hold?.touch ?? nx.withEvent)}</b> to {nx.event.short} <i>{BAND_LABEL[band]}</i>
                </button>
              ) : (
                <span className={t.muted}>No release soon</span>
              )}
            </span>
            <span className={g.actions}>
              <button type="button" onClick={() => close(p, 1)} disabled={!authority}>
                Close
              </button>
              <button type="button" onClick={() => close(p, 0.5)} disabled={!authority}>
                50%
              </button>
              <button type="button" onClick={() => setTpsl(p)} disabled={!authority}>
                TP/SL
              </button>
              {fixable ? (
                <button
                  type="button"
                  className={g.neutral}
                  onClick={fixOdds}
                  title={`Cut to the largest leverage whose odds through ${nx!.event.short} stay under ${FIX_ACCEPT * 100}%: a reduce-only order you sign`}
                >
                  Fix my odds
                </button>
              ) : null}
              <button type="button" className={fixable ? undefined : g.neutral} onClick={() => neutralize(p, nx?.event.id)}>
                Neutralize
              </button>
            </span>
          </div>
        );
      })}
      {tpsl ? <TpslDialog p={tpsl} onClose={() => setTpsl(null)} current={acct?.triggers[`${tpsl.symbol}:${tpsl.subaccountIndex}`] ?? null} /> : null}
    </div>
  );
}

function TpslDialog({ p, onClose, current }: { p: Position; onClose: () => void; current: { takeProfit: number | null; stopLoss: number | null } | null }) {
  const { authority: signer, viewer, transact } = useTerminal();
  const authority = signer ?? viewer;
  const dp = priceDecimals(p.markPrice);
  const [tp, setTp] = useState(current?.takeProfit ? String(current.takeProfit.toFixed(dp)) : "");
  const [sl, setSl] = useState(current?.stopLoss ? String(current.stopLoss.toFixed(dp)) : "");
  const tpN = Number(tp) > 0 ? Number(tp) : null;
  const slN = Number(sl) > 0 ? Number(sl) : null;
  const long = p.side === "long";
  const bad =
    (tpN !== null && (long ? tpN <= p.markPrice : tpN >= p.markPrice)) || (slN !== null && (long ? slN >= p.markPrice : slN <= p.markPrice)) || (tpN === null && slN === null);
  return (
    <div className={g.pop} role="dialog" aria-label={`TP/SL for ${p.symbol}`}>
      <p className={g.popHead}>
        {p.symbol} {p.side} · mark {px(p.markPrice, dp)}
        {p.phoenixLiquidationPrice ? ` · liq ${px(p.phoenixLiquidationPrice, dp)}` : ""}
      </p>
      <label>
        Take profit ({long ? "above" : "below"} mark)
        <input inputMode="decimal" value={tp} onChange={(e) => setTp(e.target.value.replace(/[^0-9.]/g, ""))} />
      </label>
      <label>
        Stop loss ({long ? "below" : "above"} mark)
        <input inputMode="decimal" value={sl} onChange={(e) => setSl(e.target.value.replace(/[^0-9.]/g, ""))} />
      </label>
      <div className={g.popActions}>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={bad || !authority}
          onClick={() => {
            if (!authority) return;
            transact({
              req: { action: "tpsl", authority, symbol: p.symbol, subaccountIndex: p.subaccountIndex, positionSide: p.side, takeProfit: tpN, stopLoss: slN },
              title: `TP / SL on ${p.symbol} ${p.side}`,
            });
            onClose();
          }}
        >
          Review
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// ---------------- open orders ----------------

function Orders({ rows }: { rows: OpenOrder[] }) {
  const { authority: signer, viewer, transact, symbol } = useTerminal();
  const authority = signer ?? viewer;
  if (!rows.length) return <p className={t.empty}>No resting orders.</p>;
  const cancel = (os: OpenOrder[], title: string) => {
    if (!authority || !os.length) return;
    const first = os[0]!;
    transact({
      req: {
        action: "cancel",
        authority,
        symbol: first.symbol,
        subaccountIndex: first.subaccountIndex,
        orders: os.map((o) => ({ priceInTicks: o.priceInTicks, orderSequenceNumber: o.orderSequenceNumber })),
      },
      title,
      signLabel: "Sign and cancel",
    });
  };
  const here = rows.filter((o) => o.symbol === symbol && o.subaccountIndex === 0 && !o.trigger);
  return (
    <div className={g.scroll}>
      <div className={`${g.head} ${g.ord}`} role="row">
        <span>Market</span>
        <span>Side</span>
        <span>Type</span>
        <span className={g.r}>Price</span>
        <span className={g.r}>Size</span>
        <span className={g.r}>Filled</span>
        <span className={g.r}>Value</span>
        <span>Flags</span>
        <span className={g.r}>
          {here.length > 1 ? (
            <button
              type="button"
              className={g.linkBtn}
              onClick={() =>
                authority &&
                transact({ req: { action: "cancel", authority, symbol, subaccountIndex: 0, orders: "all" }, title: `Cancel all ${symbol} orders`, signLabel: "Sign and cancel all" })
              }
            >
              Cancel all {symbol}
            </button>
          ) : null}
        </span>
      </div>
      {rows.map((o) => {
        const dp = priceDecimals(o.price);
        const filled = o.initialSize > 0 ? 1 - o.size / o.initialSize : 0;
        return (
          <div key={o.key} className={`${g.row} ${g.ord}`} role="row">
            <span className={g.mkt}>
              <Link href={`/trade/${o.symbol}`} className={g.sym}>
                {o.symbol}
              </Link>
              {o.subaccountIndex > 0 ? <span className={g.tag}>Iso</span> : null}
            </span>
            <span className={o.side === "buy" ? t.up : t.down}>{o.side === "buy" ? "Buy" : "Sell"}</span>
            <span>{o.trigger ? "Trigger" : o.type.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}</span>
            <span className={g.r}>{px(o.price, dp)}</span>
            <span className={g.r}>{qty(o.size, o.size >= 100 ? 2 : 4)}</span>
            <span className={g.r}>{(filled * 100).toFixed(0)}%</span>
            <span className={g.r}>{usd(o.size * o.price)}</span>
            <span className={t.muted}>{o.reduceOnly ? "Reduce only" : ""}</span>
            <span className={g.actions}>
              {o.trigger ? (
                <span className={t.muted}>edit in TP/SL</span>
              ) : (
                <button type="button" disabled={!authority} onClick={() => cancel([o], `Cancel ${o.side} ${o.size} ${o.symbol} @ ${px(o.price, dp)}`)}>
                  Cancel
                </button>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ---------------- history ----------------

function History<K extends HistoryKind>({ kind, authority, only, refreshKey }: { kind: K; authority: string; only: string | null; refreshKey: number }) {
  const [rows, setRows] = useState<HistoryRow<K>[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "more" | "error">("loading");
  const [err, setErr] = useState<string | null>(null);

  // First page; refreshed when the account changes (a fill or a funding tick).
  const bucket = Math.floor(refreshKey / 30_000);
  useEffect(() => {
    let alive = true;
    fetchHistory(kind, authority)
      .then((p) => {
        if (!alive) return;
        setRows(p.rows);
        setNext(p.next);
        setState("ready");
      })
      .catch((e: Error) => {
        if (!alive) return;
        setErr(e.message);
        setState("error");
      });
    return () => {
      alive = false;
    };
  }, [kind, authority, bucket]);

  const more = useCallback(() => {
    if (state !== "ready" || !next) return;
    setState("more");
    fetchHistory(kind, authority, next)
      .then((p) => {
        setRows((r) => [...r, ...p.rows]);
        setNext(p.next);
        setState("ready");
      })
      .catch(() => setState("ready"));
  }, [state, next, kind, authority]);

  const shown = useMemo(() => (only ? rows.filter((r) => ("symbol" in r ? r.symbol === only : true)) : rows), [rows, only]);

  if (state === "loading") return <p className={t.empty}>Loading from Phoenix…</p>;
  if (state === "error") return <p className={t.empty}>{err}</p>;
  if (!shown.length && !next) return <p className={t.empty}>Nothing here yet.</p>;

  const cols = kind === "trades" ? g.fills : kind === "funding" ? g.fund : kind === "orders" ? g.ohist : g.coll;
  return (
    <div className={g.hist}>
      <div className={`${g.head} ${cols}`} role="row">
        {kind === "trades" ? (
          <>
            <span>Time</span>
            <span>Market</span>
            <span>Side</span>
            <span className={g.r}>Price</span>
            <span className={g.r}>Size</span>
            <span className={g.r}>Value</span>
            <span className={g.r}>Fee</span>
            <span className={g.r}>Realized PnL</span>
            <span className={g.r}>Tx</span>
          </>
        ) : kind === "funding" ? (
          <>
            <span>Time</span>
            <span>Market</span>
            <span>Side</span>
            <span className={g.r}>Size</span>
            <span className={g.r}>Rate</span>
            <span className={g.r}>Payment</span>
          </>
        ) : kind === "orders" ? (
          <>
            <span>Time</span>
            <span>Market</span>
            <span>Side</span>
            <span>Type</span>
            <span className={g.r}>Price</span>
            <span className={g.r}>Size</span>
            <span>Status</span>
          </>
        ) : (
          <>
            <span>Time</span>
            <span>Kind</span>
            <span className={g.r}>Amount</span>
            <span>Account</span>
            <span className={g.r}>Tx</span>
          </>
        )}
      </div>
      <VirtualRows
        className={g.vbody}
        rows={shown}
        rowHeight={32}
        onEnd={next ? more : undefined}
        footer={state === "more" ? <p className={g.more}>Loading more…</p> : null}
        render={(r) => <HistoryLine key={r.key} kind={kind} r={r} cols={cols} />}
      />
    </div>
  );
}

function HistoryLine({ kind, r, cols }: { kind: HistoryKind; r: FillRow | FundingRow | OrderRow | CollateralRow; cols: string }) {
  if (kind === "trades") {
    const f = r as FillRow;
    const dp = priceDecimals(f.price);
    return (
      <div className={`${g.row} ${g.vrow} ${cols}`} role="row">
        <span className={t.muted}>{dayTime(f.at)}</span>
        <span className={g.sym}>{f.symbol}</span>
        <span className={f.side === "buy" ? t.up : t.down}>{f.side === "buy" ? "Buy" : "Sell"}</span>
        <span className={g.r}>{px(f.price, dp)}</span>
        <span className={g.r}>{qty(f.size, f.size >= 100 ? 2 : 4)}</span>
        <span className={g.r}>{usd(f.size * f.price)}</span>
        <span className={g.r}>{usd(f.fee)}</span>
        <span className={`${g.r} ${f.realizedPnl > 0 ? t.up : f.realizedPnl < 0 ? t.down : t.muted}`}>{f.realizedPnl ? signedUsd(f.realizedPnl) : "—"}</span>
        <span className={g.r}>
          <a className={g.tx} href={`https://solscan.io/tx/${f.signature}`} target="_blank" rel="noreferrer">
            {shortSig(f.signature)}
          </a>
        </span>
      </div>
    );
  }
  if (kind === "funding") {
    const f = r as FundingRow;
    return (
      <div className={`${g.row} ${g.vrow} ${cols}`} role="row">
        <span className={t.muted}>{dayTime(f.at)}</span>
        <span className={g.sym}>{f.symbol}</span>
        <span className={f.side === "long" ? t.up : t.down}>{f.side === "long" ? "Long" : "Short"}</span>
        <span className={g.r}>{qty(f.size, f.size >= 100 ? 2 : 4)}</span>
        <span className={g.r}>{f.ratePct.toFixed(4)}%</span>
        <span className={`${g.r} ${f.payment >= 0 ? t.up : t.down}`}>{signedUsd(f.payment)}</span>
      </div>
    );
  }
  if (kind === "orders") {
    const o = r as OrderRow;
    return (
      <div className={`${g.row} ${g.vrow} ${cols}`} role="row">
        <span className={t.muted}>{dayTime(o.at)}</span>
        <span className={g.sym}>{o.symbol}</span>
        <span className={o.side === "buy" ? t.up : t.down}>{o.side === "buy" ? "Buy" : "Sell"}</span>
        <span>{o.type}</span>
        <span className={g.r}>{o.price ? px(o.price, priceDecimals(o.price)) : "Market"}</span>
        <span className={g.r}>{o.size ?? "—"}</span>
        <span className={t.muted}>{o.status}</span>
      </div>
    );
  }
  const c = r as CollateralRow;
  return (
    <div className={`${g.row} ${g.vrow} ${cols}`} role="row">
      <span className={t.muted}>{dayTime(c.at)}</span>
      <span style={{ textTransform: "capitalize" }}>{c.kind}</span>
      <span className={`${g.r} ${c.kind === "withdraw" ? t.down : ""}`}>{usd(c.amount)}</span>
      <span className={t.muted}>{c.subaccountIndex === 0 ? "Cross" : `Isolated #${c.subaccountIndex}`}</span>
      <span className={g.r}>
        <a className={g.tx} href={`https://solscan.io/tx/${c.signature}`} target="_blank" rel="noreferrer">
          {shortSig(c.signature)}
        </a>
      </span>
    </div>
  );
}
