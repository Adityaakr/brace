"use client";

import { useCallback, useMemo, useState } from "react";
import { groupSteps, shapeBook, stepDecimals, type BookRow } from "@/lib/terminal/book";
import { clock, compactUsd, px, qty } from "@/lib/terminal/format";
import { useSlice } from "@/lib/terminal/store";
import { useHydrated } from "../../_lib/useHydrated";
import { useTerminal } from "./context";
import t from "./terminal.module.css";
import b from "./book.module.css";

type Unit = "base" | "usd";

/**
 * L2 book and the tape. Frames arrive ~2/s; the store hands React at most
 * one per animation frame, and shaping is one pass per side, so the panel
 * costs well under a millisecond per update. Click a level to price the ticket.
 */
export function OrderBook() {
  const { symbol, market, dp, setTicketPrice, account } = useTerminal();
  const [tab, setTab] = useState<"book" | "trades">("book");
  const [unit, setUnit] = useState<Unit>("base");
  const book = useSlice(market.book);
  const mark = useSlice(market.tick, (x) => x.mark);
  const status = useSlice(account.status);
  const [box, rows] = useFitRows();

  const ref = mark ?? book?.bids[0]?.[0] ?? 1;
  // Regroup only when the price moves a quarter-decade, so the choices do not flicker with every tick.
  const band = ref > 0 ? Math.round(Math.log10(ref) * 4) : 0;
  const steps = useMemo(() => groupSteps(10 ** (band / 4)), [band]);
  const [stepIdx, setStepIdx] = useState(0);
  const step = steps[Math.min(stepIdx, steps.length - 1)]!;
  const sdp = Math.max(stepDecimals(step), 0);

  const shaped = useMemo(() => (book ? shapeBook(book, step, rows) : null), [book, step, rows]);
  const mine = useMemo(() => {
    const acct = status.phase === "ready" ? status.data : null;
    const set = new Set<string>();
    for (const o of acct?.orders ?? []) if (o.symbol === symbol) set.add(bucketKey(o.price, step, o.side === "sell" ? "ask" : "bid"));
    return set;
  }, [status, symbol, step]);

  const sizeDp = useMemo(() => {
    const s = shaped?.bids[0]?.size ?? shaped?.asks[0]?.size ?? 1;
    return s >= 1000 ? 0 : s >= 10 ? 2 : s >= 1 ? 3 : 4;
  }, [shaped?.bids, shaped?.asks]);

  return (
    <div className={b.wrap}>
      <div className={t.tabs} role="tablist" aria-label="Book or trades">
        <button type="button" role="tab" className={t.tab} aria-selected={tab === "book"} onClick={() => setTab("book")}>
          Order book
        </button>
        <button type="button" role="tab" className={t.tab} aria-selected={tab === "trades"} onClick={() => setTab("trades")}>
          Trades
        </button>
        <span className={b.tools}>
          {tab === "book" ? (
            <select className={b.select} value={stepIdx} onChange={(e) => setStepIdx(Number(e.target.value))} aria-label="Price grouping">
              {steps.map((s, i) => (
                <option key={s} value={i}>
                  {s.toFixed(Math.max(stepDecimals(s), 0))}
                </option>
              ))}
            </select>
          ) : null}
          <button type="button" className={b.unit} onClick={() => setUnit((u) => (u === "base" ? "usd" : "base"))} title="Show sizes in base or USD">
            {unit === "base" ? symbol : "USD"}
          </button>
        </span>
      </div>

      {tab === "book" ? (
        <div className={b.book} ref={box} role="table" aria-label={`${symbol} order book`}>
          <div className={b.head} role="row">
            <span role="columnheader">Price</span>
            <span role="columnheader">Size ({unit === "base" ? symbol : "USD"})</span>
            <span role="columnheader">Total</span>
          </div>
          {!shaped ? (
            <p className={t.empty}>Connecting to Phoenix…</p>
          ) : (
            <>
              <div className={b.asks} role="rowgroup">
                {padRows(shaped.asks, rows)
                  .slice()
                  .reverse()
                  .map((r, i) => (
                    <Level key={`a${i}`} r={r} side="ask" max={shaped.maxTotal} dp={sdp || dp} sizeDp={sizeDp} unit={unit} mine={r ? mine.has(bucketKey(r.price, step, "ask")) : false} onPick={setTicketPrice} />
                  ))}
              </div>
              <div className={b.spread} role="row">
                <span className={b.mid}>{px(mark ?? shaped.mid, dp)}</span>
                <span className={t.muted}>
                  Spread {shaped.spread !== null ? px(shaped.spread, sdp || dp) : "—"}
                  {shaped.spreadPct !== null ? ` · ${(shaped.spreadPct * 100).toFixed(3)}%` : ""}
                </span>
              </div>
              <div className={b.bids} role="rowgroup">
                {padRows(shaped.bids, rows).map((r, i) => (
                  <Level key={`b${i}`} r={r} side="bid" max={shaped.maxTotal} dp={sdp || dp} sizeDp={sizeDp} unit={unit} mine={r ? mine.has(bucketKey(r.price, step, "bid")) : false} onPick={setTicketPrice} />
                ))}
              </div>
              <Imbalance bids={shaped.bids} asks={shaped.asks} />
            </>
          )}
        </div>
      ) : (
        <Tape unit={unit} />
      )}
    </div>
  );
}

const ROW_PX = 21;
/** Fixed chrome inside the book: header 26 + spread 34 + imbalance 30 + slack. */
const CHROME_PX = 96;

/** Rows per side that fit the measured book height (min 5, max 30). */
function useFitRows(): [React.RefCallback<HTMLDivElement>, number] {
  const [rows, setRows] = useState(10);
  const ref = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const fit = () => {
      const h = el.clientHeight;
      if (h > 0) setRows(Math.max(5, Math.min(30, Math.floor((h - CHROME_PX) / ROW_PX / 2))));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, rows];
}

function bucketKey(price: number, step: number, side: "bid" | "ask") {
  const k = side === "ask" ? Math.ceil(price / step - 1e-9) : Math.floor(price / step + 1e-9);
  return `${side}:${k}`;
}

function padRows(rows: BookRow[], n: number): (BookRow | null)[] {
  const out: (BookRow | null)[] = rows.slice(0, n);
  while (out.length < n) out.push(null);
  return out;
}

function Level({
  r,
  side,
  max,
  dp,
  sizeDp,
  unit,
  mine,
  onPick,
}: {
  r: BookRow | null;
  side: "bid" | "ask";
  max: number;
  dp: number;
  sizeDp: number;
  unit: Unit;
  mine: boolean;
  onPick: (p: number) => void;
}) {
  if (!r) return <div className={b.row} role="row" aria-hidden="true" />;
  const pct = max > 0 ? Math.min(100, (r.total / max) * 100) : 0;
  return (
    <button
      type="button"
      role="row"
      className={b.row}
      data-side={side}
      data-mine={mine || undefined}
      style={{ "--depth": `${pct}%` } as React.CSSProperties}
      onClick={() => onPick(r.price)}
      title="Use this price in the ticket"
    >
      <span role="cell" className={side === "ask" ? b.ask : b.bid}>
        {px(r.price, dp)}
      </span>
      <span role="cell">{unit === "base" ? qty(r.size, sizeDp) : compactUsd(r.notional)}</span>
      <span role="cell" className={b.total}>
        {unit === "base" ? qty(r.total, sizeDp) : compactUsd(r.total * r.price)}
      </span>
    </button>
  );
}

/** Bid/ask pressure across the visible depth. */
function Imbalance({ bids, asks }: { bids: BookRow[]; asks: BookRow[] }) {
  const bv = bids.reduce((s, r) => s + r.notional, 0);
  const av = asks.reduce((s, r) => s + r.notional, 0);
  const total = bv + av;
  if (!total) return null;
  const bp = (bv / total) * 100;
  return (
    <div className={b.imb} aria-label={`Visible depth: ${bp.toFixed(0)}% bids`}>
      <span className={b.bid}>B {bp.toFixed(0)}%</span>
      <div className={b.imbBar}>
        <i style={{ width: `${bp}%` }} />
      </div>
      <span className={b.ask}>{(100 - bp).toFixed(0)}% S</span>
    </div>
  );
}

function Tape({ unit }: { unit: Unit }) {
  const { market, dp, symbol, setTicketPrice } = useTerminal();
  const tape = useSlice(market.tape);
  // Trade times are local clock times: the server's zone is not the reader's (React #418).
  const hydrated = useHydrated();
  const sizeDp = tape[0] ? (tape[0].size >= 1000 ? 0 : tape[0].size >= 10 ? 2 : 4) : 3;
  return (
    <div className={b.tape} role="table" aria-label={`${symbol} recent trades`}>
      <div className={b.head} role="row">
        <span role="columnheader">Price</span>
        <span role="columnheader">Size ({unit === "base" ? symbol : "USD"})</span>
        <span role="columnheader">Time</span>
      </div>
      <div className={b.tapeBody}>
        {tape.length === 0 ? <p className={t.empty}>No trades yet in this session.</p> : null}
        {tape.map((p) => (
          <a
            key={`${p.sig}${p.price}${p.size}${p.at}`}
            role="row"
            className={b.print}
            href={p.sig ? `https://solscan.io/tx/${p.sig}` : undefined}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => {
              if (!e.metaKey && !e.ctrlKey) {
                e.preventDefault();
                setTicketPrice(p.price);
              }
            }}
            title="Click to use this price; ⌘-click for the transaction"
          >
            <span role="cell" className={p.side === "buy" ? b.bid : b.ask}>
              {px(p.price, dp)}
            </span>
            <span role="cell">{unit === "base" ? qty(p.size, sizeDp) : compactUsd(p.size * p.price)}</span>
            <span role="cell" className={b.total}>
              {hydrated ? clock(p.at) : ""}
            </span>
          </a>
        ))}
      </div>
    </div>
  );
}
