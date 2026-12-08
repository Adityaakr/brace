"use client";

import Link from "next/link";
import type { OpenOrder } from "@/lib/terminal/account";
import { priceDecimals, px, qty } from "@/lib/terminal/format";
import { tradeHref } from "../../_lib/links";
import { ClientTime } from "../ClientTime";
import { useLive, useLiveAccount } from "./live";

/**
 * Open orders and triggers, live from the same Phoenix read as the position
 * cards (so a fill or a cancel shows within seconds), with Cancel for resting
 * orders. Until that first browser read lands, the server's order list
 * (`fallback`) stands in.
 */
export function LiveOrders({ fallback }: { fallback: React.ReactNode }) {
  const { owner, readOnly, transact } = useLive();
  const { acct, status } = useLiveAccount();
  if (!acct || acct.partial) return <>{fallback}</>;
  const rows = acct.orders;
  const stale =
    status.phase === "error" ? (
      <p className="tiny faint" role="status" style={{ padding: "10px 14px", margin: 0 }} data-testid="orders-stale">
        {status.message} Orders as read at <ClientTime at={acct.fetchedAt} />.
      </p>
    ) : null;
  if (!rows.length) {
    return (
      <>
        {stale}
        <div className="empty" data-testid="orders-empty">
          <strong>No open orders.</strong>
          <p>Resting limit orders and triggers show here, live, with cancel.</p>
        </div>
      </>
    );
  }
  const cancel = (o: OpenOrder) =>
    transact({
      req: { action: "cancel", authority: owner, symbol: o.symbol, subaccountIndex: o.subaccountIndex, orders: [{ priceInTicks: o.priceInTicks, orderSequenceNumber: o.orderSequenceNumber }] },
      title: `Cancel ${o.side} ${qty(o.size, 4)} ${o.symbol} @ ${px(o.price, priceDecimals(o.price))}`,
      signLabel: "Sign and cancel",
    });
  return (
    <div className="tbl-wrap">
      {stale}
      <table className="tbl" data-testid="orders-live">
        <caption className="sr-only">Open orders</caption>
        <thead>
          <tr>
            <th scope="col">Market</th>
            <th scope="col">Side</th>
            <th scope="col">Type</th>
            <th scope="col" className="r">
              Price
            </th>
            <th scope="col" className="r">
              Remaining
            </th>
            <th scope="col">Account</th>
            <th scope="col" />
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => (
            <tr key={o.key}>
              <td>
                <Link href={tradeHref(o.symbol)} prefetch={false}>
                  <strong>{o.symbol}</strong>
                </Link>
              </td>
              <td className={o.side === "buy" ? "up" : "down"}>
                {o.side === "buy" ? "Buy" : "Sell"}
                {o.reduceOnly ? <span className="tiny faint"> reduce</span> : null}
              </td>
              <td className="faint">{o.trigger ? "trigger" : o.type}</td>
              <td className="r num">{px(o.price, priceDecimals(o.price))}</td>
              <td className="r num">{qty(o.size, 4)}</td>
              <td className="faint">{o.subaccountIndex === 0 ? "Cross" : `#${o.subaccountIndex}`}</td>
              <td className="r">
                {!readOnly && !o.trigger ? (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => cancel(o)} data-testid="order-cancel">
                    Cancel
                  </button>
                ) : (
                  <Link href={tradeHref(o.symbol)} className="link tiny" prefetch={false}>
                    manage
                  </Link>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
