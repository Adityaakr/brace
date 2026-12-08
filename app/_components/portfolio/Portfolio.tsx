import Link from "next/link";
import { Suspense } from "react";
import { getAccount } from "@/lib/phoenix";
import type { Account } from "@/lib/types";
import { walletBalances } from "../../_lib/balances";
import { getWalletView } from "../../_lib/data";
import { fmtPrice, fmtUsd, fmtUsdCompact, shortAddr } from "../../_lib/format";
import { liveDataFor } from "../../_lib/live";
import { tradeHref } from "../../_lib/links";
import type { EventExposure, Position } from "../../_lib/model";
import { getFills, getFunding, getOrders, getSummary, getTransfers, RANGES, volumeSince, type Fill, type Range, type Read } from "../../_lib/portfolio";
import { RiskMatrix } from "../book/RiskMatrix";
import { PnlChart } from "../charts/PnlChart";
import type { WindowStats } from "./AccountCard";
import { AccountCard, LiveAccount, LiveOrders, OtherWallets, PnlEmpty, PositionCards, PositionCount, Protection, RetryButton } from "./client";
import { flatNote } from "./flat-note";
import { VenuePositions } from "./VenuePositions";
import { WorldPositions } from "../world/WorldPositions";
import type { FundsMode } from "./figures";
import s from "./portfolio.module.css";

export const TABS = [
  { k: "positions", label: "Positions" },
  { k: "orders", label: "Open orders" },
  { k: "risk", label: "Event risk" },
  { k: "balances", label: "Balances" },
  { k: "trades", label: "Trade history" },
  { k: "funding", label: "Funding history" },
  { k: "history", label: "Order history" },
  { k: "transfers", label: "Transfers" },
] as const;
export type Tab = (typeof TABS)[number]["k"];

export function tabOf(v: unknown): Tab {
  return TABS.some((t) => t.k === v) ? (v as Tab) : "positions";
}
export function rangeOf(v: unknown): Range {
  return typeof v === "string" && v in RANGES ? (v as Range) : "7d";
}

const DAY = 86_400_000;
/** Fills read for the stats and Trade history: the most recent ones, newest first. */
const FILLS_READ = 200;

function when(ms: number): string {
  return new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/New_York" });
}

/**
 * One trader's whole Phoenix account, the way an exchange portfolio reads:
 * equity, PnL, volume, fees and funding over a window, a PnL chart, and tabs
 * for positions, open orders, event risk (every position through every
 * upcoming release), balances and the four histories. `base` is the page's
 * own path, so tab and range links stay on it. Read-only views (a pasted
 * wallet) drop the funds buttons and Neutralize actions.
 */
export async function Portfolio({ address, now, tab, range, base, readOnly, action }: { address: string; now: number; tab: Tab; range: Range; base: string; readOnly: boolean; action?: FundsMode | null }) {
  const [view, account, summary, bal, fillsRead] = await Promise.all([
    getWalletView(address, now),
    // null = Phoenix did not answer (throttled or down), not "no account": the browser reads it live then.
    getAccount(address).catch(() => null),
    getSummary(address, range),
    readOnly ? Promise.resolve(null) : walletBalances(address),
    getFills(address, FILLS_READ),
  ]);
  const fills = fillsRead?.data ?? null;
  const positions: Position[] = view.ok ? view.data.wallet.positions : [];
  const exposures: EventExposure[] = view.ok ? view.data.exposures : [];
  const pnl = summary.pnl;
  const last = pnl?.at(-1);
  const since = now - (range === "24h" ? DAY : range === "7d" ? 7 * DAY : 30 * DAY);
  const vol = volumeSince(fills ?? [], since, (fills?.length ?? 0) < FILLS_READ);
  const stats: WindowStats = {
    range,
    pnl: last ? last.pnl : null,
    fees: last ? last.fees : null,
    funding: last ? last.funding : null,
    feesFromFills: fills ? fills.filter((f) => f.at >= since).reduce((a, f) => a + f.fee, 0) : null,
    volume: fills ? `${vol.partial ? "≥ " : ""}${fmtUsdCompact(vol.usd)}` : null,
    netDeposits: summary.totals ? summary.totals.deposited - summary.totals.withdrawn : null,
  };
  const live = await liveDataFor(address, now);
  const href = (t: Tab, r: Range = range) => {
    const q = new URLSearchParams();
    if (t !== "positions") q.set("tab", t);
    if (r !== "7d") q.set("range", r);
    const qs = q.toString();
    return qs ? `${base}?${qs}` : base;
  };
  const counts: Partial<Record<Tab, number>> = { risk: exposures.filter((x) => x.odds.length).length };

  return (
    <LiveAccount data={live} readOnly={readOnly}>
      <div className={s.wrap}>
        <section className={s.top} aria-label="Account summary">
          <div className={`box ${s.stats}`}>
            <div className={s.acct}>
              <span className={s.avatar} aria-hidden="true" />
              <span className="num" title={address}>
                {shortAddr(address)}
              </span>
              {readOnly ? <span className="tag">Read only</span> : <span className="tag" data-tone="accent">Your account</span>}
              <a href={`https://solscan.io/account/${address}`} target="_blank" rel="noreferrer" className="link tiny">
                Solscan ↗
              </a>
            </div>
            <AccountCard stats={stats} wallet={bal} initial={action ?? null} />
          </div>
          <div className={`box ${s.chartBox}`}>
            <div className="box-head">
              <h2>PnL</h2>
              <nav className="pills" aria-label="Chart range">
                {(Object.keys(RANGES) as Range[]).map((r) => (
                  <Link key={r} href={href(tab, r)} aria-current={r === range ? "page" : undefined} scroll={false} prefetch={false}>
                    {r.toUpperCase()}
                  </Link>
                ))}
              </nav>
            </div>
            <div className={s.chart}>
              {pnl && pnl.length > 1 ? (
                <PnlChart points={pnl} />
              ) : (
                <PnlEmpty readOnly={readOnly} failed={summary.pnlFailed} />
              )}
            </div>
          </div>
        </section>

        <section className="box" aria-label="Account detail">
          <nav className={`tabs-line ${s.tabs}`} aria-label="Portfolio views">
            {TABS.map((t) => (
              <Link key={t.k} href={href(t.k)} aria-current={t.k === tab ? "page" : undefined} scroll={false} prefetch={false}>
                {t.label}
                {t.k === "positions" ? <PositionCount /> : counts[t.k] ? <span className="tab-count">{counts[t.k]}</span> : null}
              </Link>
            ))}
          </nav>
          {tab === "positions" ? (
            <>
              {readOnly ? null : <OtherWallets current={address} />}
              <PositionCards emptyHint={flatNote(fills, now, readOnly, href("trades"), FILLS_READ) ?? (readOnly ? "This wallet holds nothing on Phoenix right now." : undefined)} />
              <Protection />
              <WorldPositions address={address} />
              <Suspense fallback={null}>
                <VenuePositions address={address} now={now} />
              </Suspense>
            </>
          ) : tab === "risk" ? (
            <div className="box-body">
              {positions.length ? (
                <>
                  <p className="small muted" style={{ margin: "0 0 12px" }}>
                    Modeled liq odds for every position through every upcoming release that moves it. {readOnly ? "" : "Tap a cell to hedge, cut or step aside before it."}
                  </p>
                  <RiskMatrix address={address} positions={positions} exposures={exposures} now={now} maxEvents={8} maxRows={30} caption="Liq odds per position per upcoming event" />
                </>
              ) : (
                <Empty title={view.ok ? "No open positions." : "Phoenix did not answer."} body={view.ok ? "Event risk appears here for every position you hold." : "Event risk shows again on the next refresh; your positions load live on the Positions tab."} />
              )}
            </div>
          ) : tab === "balances" ? (
            <Balances account={account} bal={bal} totals={summary.totals} />
          ) : tab === "orders" ? (
            <LiveOrders fallback={<History tab={tab} address={address} fills={fillsRead} tradesHref={href("trades")} />} />
          ) : (
            <History tab={tab} address={address} fills={fillsRead} tradesHref={href("trades")} />
          )}
        </section>
      </div>
    </LiveAccount>
  );
}

function Empty({ title, body, retry = false, link }: { title: string; body: string; retry?: boolean; link?: { href: string; label: string } }) {
  return (
    <div className="empty" role={retry ? "alert" : undefined}>
      <strong>{title}</strong>
      <p>{body}</p>
      {retry ? <RetryButton /> : null}
      {link ? (
        <Link href={link.href} className="btn btn-sm" scroll={false} prefetch={false}>
          {link.label}
        </Link>
      ) : null}
    </div>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Over a history table served from the last good copy while Phoenix is failing: say when it was read. */
function AsOf({ read }: { read: Read<unknown> }) {
  if (!read.stale) return null;
  return (
    <p className="tiny faint" role="status" style={{ padding: "10px 14px", margin: 0 }} data-testid="history-stale">
      Phoenix is not answering right now; this is the copy read at {when(read.at)} ET. <RetryButton label="Retry" />
    </p>
  );
}

function Balances({ account, bal, totals }: { account: Account | null; bal: { sol: number | null; usdc: number | null } | null; totals: { deposited: number; withdrawn: number } | null }) {
  const rows: { name: string; where: string; value: string }[] = [];
  if (account?.cross) rows.push({ name: "USDC", where: "Phoenix · cross margin", value: fmtUsd(account.cross.equity, { cents: true }) });
  for (const p of account?.positions ?? []) if (p.marginMode === "isolated") rows.push({ name: "USDC", where: `Phoenix · isolated ${p.symbol} (subaccount ${p.subaccountIndex})`, value: fmtUsd(p.collateral, { cents: true }) });
  if (bal) {
    rows.push({ name: "USDC", where: "Wallet", value: bal.usdc === null ? "—" : fmtUsd(bal.usdc, { cents: true }) });
    rows.push({ name: "SOL", where: "Wallet (pays network fees)", value: bal.sol === null ? "—" : `${bal.sol.toFixed(4)} SOL` });
  }
  if (!rows.length) return <Empty title="No balances yet." body="Deposit USDC to open your Phoenix account." />;
  return (
    <div className="tbl-wrap">
      <table className="tbl">
        <caption className="sr-only">Balances</caption>
        <thead>
          <tr>
            <th scope="col">Asset</th>
            <th scope="col">Where</th>
            <th scope="col" className="r">
              Balance
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.where}>
              <td>
                <strong>{r.name}</strong>
              </td>
              <td className="faint">{r.where}</td>
              <td className="r num">{r.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {totals ? (
        <p className="tiny faint" style={{ padding: "10px 14px" }}>
          Lifetime on Phoenix: {fmtUsd(totals.deposited)} deposited, {fmtUsd(totals.withdrawn)} withdrawn.
        </p>
      ) : null}
    </div>
  );
}

async function History({ tab, address, fills: fillsRead, tradesHref }: { tab: Tab; address: string; fills: Read<Fill[]> | null; tradesHref: string }) {
  const failed = <Empty title="Phoenix did not answer." body="History is read live from Phoenix, and this server has no recent copy. Retry, or it loads on the next visit." retry />;
  if (tab === "trades") {
    if (!fillsRead) return failed;
    const fills = fillsRead.data;
    if (!fills.length) return <Empty title="No trades yet." body="Fills appear here as they happen." />;
    return (
      <Table
        read={fillsRead}
        caption="Trade history"
        head={["Time", "Market", "Side", "Size", "Price", "Value", "Fee", "Realized PnL", ""]}
        rows={fills.slice(0, 100).map((f) => [
          when(f.at),
          <Link key="m" href={tradeHref(f.symbol)} prefetch={false}>
            <strong>{f.symbol}</strong>
          </Link>,
          <span key="s" className={f.side === "buy" ? "up" : "down"}>
            {f.side === "buy" ? "Buy" : "Sell"}{" "}
            {f.liquidation ? (
              <span className="tag" data-tone="danger" title="Phoenix closed this position: its margin fell below maintenance">
                Liquidated
              </span>
            ) : (
              <span className="tiny faint">{f.liquidity}</span>
            )}
          </span>,
          f.size.toLocaleString("en-US", { maximumFractionDigits: 4 }),
          fmtPrice(f.price),
          fmtUsd(f.notional, { cents: true }),
          fmtUsd(f.fee, { cents: true }),
          <span key="p" className={f.realizedPnl > 0 ? "up" : f.realizedPnl < 0 ? "down" : "faint"}>
            {f.realizedPnl ? fmtUsd(f.realizedPnl, { cents: true, sign: true }) : "—"}
          </span>,
          <a key="x" href={`https://solscan.io/tx/${f.signature}`} target="_blank" rel="noreferrer" className="link tiny">
            tx ↗
          </a>,
        ])}
        right={[3, 4, 5, 6, 7]}
      />
    );
  }
  if (tab === "funding") {
    const read = await getFunding(address);
    if (!read) return failed;
    const rows = read.data;
    if (!rows.length) return <Empty title="No funding payments yet." body="Hourly funding on open positions shows here." />;
    return (
      <Table
        read={read}
        caption="Funding history"
        head={["Time", "Market", "Position", "Rate (1h)", "Payment"]}
        rows={rows.map((f) => [
          when(f.at),
          <strong key="m">{f.symbol}</strong>,
          <span key="s">
            <span className="side" data-side={f.side}>
              {f.side}
            </span>{" "}
            <span className="num">{f.size.toLocaleString("en-US", { maximumFractionDigits: 4 })}</span>
          </span>,
          `${f.ratePct.toFixed(4)}%`,
          <span key="p" className={f.payment >= 0 ? "up" : "down"}>
            {fmtUsd(f.payment, { cents: true, sign: true })}
          </span>,
        ])}
        right={[3, 4]}
      />
    );
  }
  if (tab === "transfers") {
    const read = await getTransfers(address);
    if (!read) return failed;
    const rows = read.data;
    if (!rows.length) return <Empty title="No deposits or withdrawals yet." body="Every move of collateral in or out of Phoenix shows here." />;
    return (
      <Table
        read={read}
        caption="Transfers"
        head={["Time", "Type", "Asset", "Subaccount", "Amount", ""]}
        rows={rows.map((t) => [
          when(t.at),
          <span key="k" className={t.kind === "deposit" ? "up" : t.kind === "withdraw" || t.kind === "withdrawal" ? "down" : ""}>
            {t.kind.replace(/[-_]/g, " ")}
          </span>,
          t.asset,
          t.subaccount === 0 ? "Cross" : `#${t.subaccount}`,
          fmtUsd(t.amountUsd, { cents: true }),
          t.signature ? (
            <a key="x" href={`https://solscan.io/tx/${t.signature}`} target="_blank" rel="noreferrer" className="link tiny">
              tx ↗
            </a>
          ) : (
            ""
          ),
        ])}
        right={[4]}
      />
    );
  }
  const open = tab === "orders";
  const read = await getOrders(address, open);
  if (!read) return failed;
  const rows = read.data;
  if (!rows.length) {
    const filled = fillsRead?.data.length ?? 0;
    if (!open && filled) {
      // Phoenix keeps orders that rest on the book; a market order fills at once and leaves only its fills.
      return (
        <Empty
          title="No resting orders."
          body={`Phoenix lists limit orders and triggers here. Market orders fill at once and are not kept as orders, so they are in Trade history: ${plural(filled, "fill")}.`}
          link={{ href: tradesHref, label: "See trade history" }}
        />
      );
    }
    return <Empty title={open ? "No open orders." : "No orders yet."} body={open ? "Resting limit orders and triggers show here, with cancel in the terminal." : "Every order you place shows here with its fill."} />;
  }
  return (
    <Table
      read={read}
      caption={open ? "Open orders" : "Order history"}
      head={["Placed", "Market", "Side", "Price", "Size", "Filled", "Status", ""]}
      rows={rows.map((o) => [
        o.placedAt ? when(o.placedAt) : "—",
        <strong key="m">{o.symbol}</strong>,
        <span key="s" className={o.side === "buy" ? "up" : "down"}>
          {o.side === "buy" ? "Buy" : "Sell"}
          {o.reduceOnly ? <span className="tiny faint"> reduce</span> : null}
          {o.stop ? <span className="tiny faint"> stop</span> : null}
        </span>,
        fmtPrice(o.price),
        o.size.toLocaleString("en-US", { maximumFractionDigits: 4 }),
        o.filled.toLocaleString("en-US", { maximumFractionDigits: 4 }),
        o.status || "active",
        open ? (
          <Link key="c" href={tradeHref(o.symbol)} className="link tiny" prefetch={false}>
            manage
          </Link>
        ) : (
          ""
        ),
      ])}
      right={[3, 4, 5]}
    />
  );
}

function Table({ read, caption, head, rows, right }: { read: Read<unknown>; caption: string; head: string[]; rows: React.ReactNode[][]; right: number[] }) {
  return (
    <div className="tbl-wrap">
      <AsOf read={read} />
      <table className="tbl">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col" className={right.includes(i) ? "r" : undefined}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className={`${right.includes(j) ? "r " : ""}num`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
