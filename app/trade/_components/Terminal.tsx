"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { accountHandle } from "@/lib/terminal/account";
import { holdMarket, marketStore } from "@/lib/terminal/market";
import { priceDecimals, tickDecimals } from "@/lib/terminal/format";
import { useWallet } from "@/lib/wallet/store";
import type { Position } from "@/lib/types";
import type { TerminalData } from "../_lib/data";
import { AccountPanel } from "./AccountPanel";
import { BottomTabs } from "./BottomTabs";
import { TerminalCtx, type Ctx, type TxIntent } from "./context";
import { MarketHeader } from "./MarketHeader";
import { OrderBook } from "./OrderBook";
import { OrderTicket } from "./OrderTicket";
import { primeServerNow } from "./useNow";
import s from "./terminal.module.css";

// The chart library (~45 KB gzip) and the dialogs load after first paint.
const Chart = dynamic(() => import("./Chart").then((m) => m.Chart), { ssr: false, loading: () => <div className={s.chartLoading} aria-busy="true" /> });
const TxDialog = dynamic(() => import("./TxDialog").then((m) => m.TxDialog), { ssr: false });
const FundsDialog = dynamic(() => import("./FundsDialog").then((m) => m.FundsDialog), { ssr: false });
const NeutralizeDrawer = dynamic(() => import("./NeutralizeDrawer").then((m) => m.NeutralizeDrawer), { ssr: false });

type MobileTab = "chart" | "book" | "trade";

export function Terminal({ data }: { data: TerminalData }) {
  primeServerNow(data.now);
  const wallet = useWallet();
  const authority = wallet.status === "connected" ? wallet.address : null;
  const specs = useMemo(() => new Map(data.specs.map((m) => [m.symbol, m])), [data.specs]);
  const spec = specs.get(data.symbol)!;

  // Live market store, seeded from the server render; connected to Phoenix while this market is open.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one store per symbol; the seed only matters on creation
  const market = useMemo(() => marketStore(data.symbol, seedOf(data)), [data.symbol]);
  useEffect(() => holdMarket(market.symbol)[1], [market]);

  // The trader's account, live while signed in.
  const account = useMemo(() => accountHandle(authority, specs), [authority, specs]);
  useEffect(() => account.start(), [account]);

  const [tx, setTx] = useState<TxIntent | null>(null);
  const [funds, setFunds] = useState<"deposit" | "withdraw" | null>(null);
  const [neutral, setNeutral] = useState<{ position: Position; eventId?: string } | null>(null);
  const [ticketPrice, setTicketPrice] = useState<number | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileTab>("chart");

  const signIn = useCallback(() => {
    // The app shell owns sign-in (Privy). It cancels this event when it handles it.
    const ev = new CustomEvent("brace:sign-in", { cancelable: true, detail: { reason: "trade" } });
    const unhandled = window.dispatchEvent(ev);
    if (unhandled) window.dispatchEvent(new CustomEvent("brace:connect-wallet"));
  }, []);

  const mark0 = data.row.mark ?? data.book?.bids[0]?.[0] ?? null;
  const ctx: Ctx = useMemo(
    () => ({
      data,
      symbol: data.symbol,
      spec,
      specs,
      picker: data.picker,
      events: data.events,
      market,
      account,
      authority,
      dp: tickDecimals(spec) ?? priceDecimals(mark0),
      transact: setTx,
      neutralize: (position, eventId) => setNeutral({ position, eventId }),
      funds: setFunds,
      signIn,
      setTicketPrice,
      ticketPrice,
    }),
    [data, spec, specs, market, account, authority, mark0, signIn, ticketPrice],
  );

  return (
    <TerminalCtx.Provider value={ctx}>
      <div className={s.terminal} data-mobile-tab={mobileTab}>
        <MarketHeader />
        <nav className={s.mobileTabs} aria-label="Terminal sections">
          {(["chart", "book", "trade"] as const).map((t) => (
            <button key={t} type="button" aria-pressed={mobileTab === t} onClick={() => setMobileTab(t)}>
              {t === "chart" ? "Chart" : t === "book" ? "Book" : "Trade"}
            </button>
          ))}
        </nav>
        <section className={`${s.panel} ${s.chartPanel}`} aria-label={`${data.symbol} chart`} data-pane="chart">
          <Chart />
        </section>
        <section className={`${s.panel} ${s.bookPanel}`} aria-label="Order book and trades" data-pane="book">
          <OrderBook />
        </section>
        <aside className={`${s.panel} ${s.ticketPanel}`} aria-label="Order ticket" data-pane="trade">
          <OrderTicket />
        </aside>
        <section className={`${s.panel} ${s.bottomPanel}`} aria-label="Your positions and orders">
          <BottomTabs />
        </section>
        <aside className={`${s.panel} ${s.accountPanel}`} aria-label="Account">
          <AccountPanel />
        </aside>
        <div className={s.mobileBar}>
          <button type="button" className={s.mBuy} onClick={() => setMobileTab("trade")}>
            Buy / Long
          </button>
          <button type="button" className={s.mSell} onClick={() => setMobileTab("trade")}>
            Sell / Short
          </button>
        </div>
      </div>
      {tx ? <TxDialog intent={tx} onClose={() => setTx(null)} onDone={() => account.refresh()} /> : null}
      {funds ? <FundsDialog kind={funds} onClose={() => setFunds(null)} /> : null}
      {neutral ? <NeutralizeDrawer position={neutral.position} eventId={neutral.eventId} onClose={() => setNeutral(null)} /> : null}
    </TerminalCtx.Provider>
  );
}

function seedOf(data: TerminalData) {
  const r = data.row;
  return {
    tick: {
      mark: r.mark,
      change24h: r.change24h,
      prevDay: r.mark !== null && r.change24h !== null ? r.mark / (1 + r.change24h) : null,
      volume24hUsd: r.volume24hUsd,
      openInterest: r.mark ? r.oiUsd / r.mark : null,
      fundingHourly: r.fundingApr !== null ? r.fundingApr / 100 / 8760 : null,
      at: data.now,
    },
    book: data.book,
    tape: data.tape,
  };
}
