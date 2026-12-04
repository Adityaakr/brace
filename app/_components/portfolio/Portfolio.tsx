import Link from "next/link";
import { getAccount } from "@/lib/phoenix";
import type { Account } from "@/lib/types";
import { walletBalances } from "../../_lib/balances";
import { getMarketsView } from "../../_lib/catalog";
import { getWalletView } from "../../_lib/data";
import { band, fmtLev, fmtMove, fmtPrice, fmtProb, fmtUsd, fmtUsdCompact, shortAddr } from "../../_lib/format";
import { neutralizeHref, tradeHref } from "../../_lib/links";
import type { EventExposure, Position } from "../../_lib/model";
import { getFills, getFunding, getOrders, getSummary, getTransfers, RANGES, volumeSince, type Range } from "../../_lib/portfolio";
import { RiskMatrix } from "../book/RiskMatrix";
import { PnlChart } from "../charts/PnlChart";
import { MarketLogo } from "../markets/MarketLogo";
import { FundsButtons, type FundsMode, type Sub } from "./FundsDialog";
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

function when(ms: number): string {
  return new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/New_York" });
}

/** Subaccounts as the funds dialog lists them: cross (0) and each isolated position's own. */
function subsOf(a: Account): Sub[] {
  const out: Sub[] = [];
  if (a.cross) out.push({ index: 0, label: "Cross", equity: a.cross.equity });
  for (const p of a.positions) if (p.marginMode === "isolated" && !out.some((x) => x.index === p.subaccountIndex)) out.push({ index: p.subaccountIndex, label: `Isolated ${p.symbol}`, equity: p.collateral });
  return out;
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
  const [view, account, summary, bal, fills, mv] = await Promise.all([
    getWalletView(address, now),
    getAccount(address).catch(() => null),
    getSummary(address, range),
    readOnly ? Promise.resolve(null) : walletBalances(address),
    getFills(address, 200),
    getMarketsView(now).catch(() => null),
  ]);
  const logos = new Map((mv?.rows ?? []).map((r) => [r.symbol, { uri: r.logoUri, color: r.color }]));
  const active = Boolean(account && !account.empty);
  const positions: Position[] = view.ok ? view.data.wallet.positions : [];
  const exposures: EventExposure[] = view.ok ? view.data.exposures : [];
  const equity = account?.totalEquity ?? 0;
  const upnl = (account?.positions ?? []).reduce((a, p) => a + p.unrealizedPnl, 0);
  const withdrawable = account?.cross ? Math.max(0, account.cross.equity - account.cross.initialMargin) : 0;
  const pnl = summary.pnl;
  const last = pnl?.at(-1);
  const since = now - (range === "24h" ? DAY : range === "7d" ? 7 * DAY : 30 * DAY);
  const vol = volumeSince(fills ?? [], since, (fills?.length ?? 0) < 200);
  const href = (t: Tab, r: Range = range) => {
    const q = new URLSearchParams();
    if (t !== "positions") q.set("tab", t);
    if (r !== "7d") q.set("range", r);
    const qs = q.toString();
    return qs ? `${base}?${qs}` : base;
  };
  const worst = new Map<string, { odds: number; ev: EventExposure }>();
  for (const x of exposures) for (const o of x.odds) {
    const k = `${o.market}|${o.side}`;
    if (!worst.has(k) || worst.get(k)!.odds < o.withEvent) worst.set(k, { odds: o.withEvent, ev: x });
  }
  const counts: Partial<Record<Tab, number>> = { positions: positions.length, risk: exposures.filter((x) => x.odds.length).length };

  return (
    <div className={s.wrap}>
      <section className={s.top} aria-label="Account summary">
        <div className={`box ${s.stats}`}>
          <div className={s.acct}>
            <span className={s.avatar} aria-hidden="true" />
            <span className="num">{shortAddr(address)}</span>
            {readOnly ? <span className="tag">Read only</span> : <span className="tag" data-tone="accent">Your account</span>}
          </div>
          <div className={s.equity}>
            <span className="kicker">Account equity</span>
            <strong className="num">{fmtUsd(equity, { cents: true })}</strong>
            <span className={`num small ${upnl >= 0 ? "up" : "down"}`}>{fmtUsd(upnl, { cents: true, sign: true })} unrealized</span>
          </div>
          <dl className={s.kv}>
            <div>
              <dt>PnL ({range})</dt>
              <dd className={`num ${last ? (last.pnl >= 0 ? "up" : "down") : ""}`}>{last ? fmtUsd(last.pnl, { cents: true, sign: true }) : "—"}</dd>
            </div>
            <div>
              <dt>Volume ({range})</dt>
              <dd className="num">
                {fills ? `${vol.partial ? "≥ " : ""}${fmtUsdCompact(vol.usd)}` : "—"}
              </dd>
            </div>
            <div>
              <dt>Fees ({range})</dt>
              <dd className="num">{last ? fmtUsd(last.fees, { cents: true }) : "—"}</dd>
            </div>
            <div>
              <dt>Funding ({range})</dt>
              <dd className={`num ${last ? (last.funding >= 0 ? "up" : "down") : ""}`}>{last ? fmtUsd(last.funding, { cents: true, sign: true }) : "—"}</dd>
            </div>
            <div>
              <dt>Margin used</dt>
              <dd className="num">{account?.cross && account.cross.equity > 0 ? `${((account.cross.maintenanceMargin / account.cross.equity) * 100).toFixed(1)}% maint.` : "—"}</dd>
            </div>
            <div>
              <dt>Net deposits</dt>
              <dd className="num">{summary.totals ? fmtUsd(summary.totals.deposited - summary.totals.withdrawn) : "—"}</dd>
            </div>
          </dl>
          {readOnly ? null : (
            <FundsButtons address={address} usdc={bal?.usdc ?? null} withdrawable={withdrawable} subs={account ? subsOf(account) : []} active={active} initial={action ?? null} />
          )}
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
              <div className="empty">
                <strong>{active ? "No PnL history for this window yet." : "No Phoenix account yet."}</strong>
                <p>{active ? "Phoenix publishes hourly PnL once the account has traded." : readOnly ? "This wallet has never deposited on Phoenix." : "Deposit USDC to activate your account and start trading."}</p>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="box" aria-label="Account detail">
        <nav className={`tabs-line ${s.tabs}`} aria-label="Portfolio views">
          {TABS.map((t) => (
            <Link key={t.k} href={href(t.k)} aria-current={t.k === tab ? "page" : undefined} scroll={false} prefetch={false}>
              {t.label}
              {counts[t.k] ? <span className="tab-count">{counts[t.k]}</span> : null}
            </Link>
          ))}
        </nav>
        {tab === "positions" ? (
          <Positions address={address} positions={positions} worst={worst} readOnly={readOnly} logos={logos} />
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
              <Empty title="No open positions." body="Event risk appears here for every position you hold." />
            )}
          </div>
        ) : tab === "balances" ? (
          <Balances account={account} bal={bal} totals={summary.totals} />
        ) : (
          <History tab={tab} address={address} fills={fills} />
        )}
      </section>
    </div>
  );
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      <p>{body}</p>
    </div>
  );
}

function Positions({
  address,
  positions,
  worst,
  readOnly,
  logos,
}: {
  address: string;
  positions: Position[];
  worst: Map<string, { odds: number; ev: EventExposure }>;
  readOnly: boolean;
  logos: Map<string, { uri?: string; color?: string }>;
}) {
  if (!positions.length) return <Empty title="No open positions." body={readOnly ? "This wallet holds nothing on Phoenix right now." : "Open one from any market; it shows here with its liq odds through the next event."} />;
  return (
    <div className="tbl-wrap">
      <table className="tbl">
        <caption className="sr-only">Open positions</caption>
        <thead>
          <tr>
            <th scope="col">Market</th>
            <th scope="col" className="r">
              Size
            </th>
            <th scope="col" className="r">
              Value
            </th>
            <th scope="col" className="r">
              Entry
            </th>
            <th scope="col" className="r">
              Mark
            </th>
            <th scope="col" className="r">
              Liq price
            </th>
            <th scope="col" className="r">
              PnL
            </th>
            <th scope="col" className="r">
              Margin
            </th>
            <th scope="col">Next event</th>
            <th scope="col">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {positions.map((p) => {
            const w = worst.get(`${p.market}|${p.side}`);
            // Neutralize where it matters: 1% liq odds or more through the next release.
            const nz = w && !readOnly && w.odds >= 0.01 ? neutralizeHref(address, p.id, w.ev.event.slug) : undefined;
            const logo = logos.get(p.market);
            const roe = p.collateral > 0 ? p.unrealizedPnl / (p.notional / Math.max(p.leverage, 1)) : 0;
            return (
              <tr key={p.id}>
                <td>
                  <Link href={tradeHref(p.market)} className="sym" prefetch={false}>
                    <MarketLogo symbol={p.market} uri={logo?.uri} color={logo?.color} size={22} />
                    <strong>{p.market}</strong>
                    <span className="side" data-side={p.side}>
                      {p.side}
                    </span>
                    <span className="num tiny faint">{fmtLev(p.leverage)}</span>
                  </Link>
                </td>
                <td className="r num">{p.size.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
                <td className="r num">{fmtUsd(p.notional)}</td>
                <td className="r num">{fmtPrice(p.entryPrice)}</td>
                <td className="r num">{fmtPrice(p.markPrice)}</td>
                <td className="r num">
                  {p.liqPrice > 0 && p.liqDistance < 1 ? (
                    <>
                      {fmtPrice(p.liqPrice)} <span className="tiny faint">{fmtMove(p.side === "long" ? -p.liqDistance : p.liqDistance, 1)}</span>
                    </>
                  ) : (
                    <span className="faint" title="No reachable liquidation price at current equity">
                      none
                    </span>
                  )}
                </td>
                <td className={`r num ${p.unrealizedPnl >= 0 ? "up" : "down"}`}>
                  {fmtUsd(p.unrealizedPnl, { cents: true, sign: true })} <span className="tiny">{fmtMove(roe, 1)}</span>
                </td>
                <td className="r num">{p.marginMode === "isolated" ? fmtUsd(p.collateral) : <span className="faint">cross</span>}</td>
                <td>
                  {w ? (
                    <Link href={`/e/${w.ev.event.slug}`} className={s.ev} prefetch={false}>
                      <span>{w.ev.event.short}</span>
                      <span className="num" data-band-text={band(w.odds)}>
                        {fmtProb(w.odds)}
                      </span>
                    </Link>
                  ) : (
                    <span className="faint tiny">none soon</span>
                  )}
                </td>
                <td className="r">
                  <span className={s.acts}>
                    <Link href={tradeHref(p.market)} className="btn btn-sm" prefetch={false}>
                      Trade
                    </Link>
                    {nz ? (
                      <Link href={nz} className="btn btn-sm btn-primary" prefetch={false}>
                        Neutralize
                      </Link>
                    ) : null}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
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

async function History({ tab, address, fills }: { tab: Tab; address: string; fills: Awaited<ReturnType<typeof getFills>> }) {
  const failed = <Empty title="Phoenix did not answer." body="History is read live from Phoenix; it shows again on the next refresh." />;
  if (tab === "trades") {
    if (!fills) return failed;
    if (!fills.length) return <Empty title="No trades yet." body="Fills appear here as they happen." />;
    return (
      <Table
        caption="Trade history"
        head={["Time", "Market", "Side", "Size", "Price", "Value", "Fee", "Realized PnL", ""]}
        rows={fills.slice(0, 100).map((f) => [
          when(f.at),
          <Link key="m" href={tradeHref(f.symbol)} prefetch={false}>
            <strong>{f.symbol}</strong>
          </Link>,
          <span key="s" className={f.side === "buy" ? "up" : "down"}>
            {f.side === "buy" ? "Buy" : "Sell"} <span className="tiny faint">{f.liquidity}</span>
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
    const rows = await getFunding(address);
    if (!rows) return failed;
    if (!rows.length) return <Empty title="No funding payments yet." body="Hourly funding on open positions shows here." />;
    return (
      <Table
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
    const rows = await getTransfers(address);
    if (!rows) return failed;
    if (!rows.length) return <Empty title="No deposits or withdrawals yet." body="Every move of collateral in or out of Phoenix shows here." />;
    return (
      <Table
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
  const rows = await getOrders(address, open);
  if (!rows) return failed;
  if (!rows.length) return <Empty title={open ? "No open orders." : "No orders yet."} body={open ? "Resting limit orders and triggers show here, with cancel in the terminal." : "Every order you place shows here with its fill."} />;
  return (
    <Table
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

function Table({ caption, head, rows, right }: { caption: string; head: string[]; rows: React.ReactNode[][]; right: number[] }) {
  return (
    <div className="tbl-wrap">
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
