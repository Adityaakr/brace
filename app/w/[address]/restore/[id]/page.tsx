import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getAccount } from "@/lib/phoenix";
import { getStore } from "@/lib/receipts/store";
import { reminderFor, restoredOf } from "@/lib/restore/service";
import { findPosition } from "@/lib/trade/seed";
import { requestNow } from "../../../../_lib/time";
import { RestoreTicket } from "../../../../_components/trade/RestoreTicket";
import s from "../../../../_components/trade/ticket.module.css";

type Props = PageProps<"/w/[address]/restore/[id]">;

export const metadata: Metadata = {
  title: "Restore after Timeout",
  description: "Buy back the size Timeout cut, with the slippage cap you chose. You review and sign.",
  robots: { index: false, follow: false },
  // The link carries a capability token: never leak it to the pages it links to.
  referrer: "no-referrer",
};

export default function RestorePage({ params, searchParams }: Props) {
  return (
    <div className="page">
      <Suspense fallback={<Skeleton />}>
        <Restore params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Restore({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const [{ address, id }, sp] = await Promise.all([params, searchParams]);
  const token = typeof sp.t === "string" ? sp.t : "";
  const store = getStore();
  const [reminder, now] = await Promise.all([reminderFor(store, id, token).catch(() => null), requestNow()]);
  if (!reminder || reminder.wallet !== decodeURIComponent(address)) {
    return (
      <section className={`card card-pad ${s.empty}`} role="alert">
        <h1 className="h2">This restore link doesn&apos;t open</h1>
        <p className="muted">It may be mistyped or cut short by your mail app. Open your book to restore by hand: buy back the size Timeout cut.</p>
        <Link className="btn" href={`/w/${encodeURIComponent(decodeURIComponent(address))}#positions`}>
          Open your book
        </Link>
      </section>
    );
  }
  const [restored, current] = await Promise.all([
    restoredOf(store, reminder.id).catch(() => null),
    getAccount(reminder.wallet)
      .then((a) => {
        const p = findPosition(a, `${reminder.symbol}-${reminder.subaccountIndex}`);
        return p ? { size: p.size, side: p.side, leverage: p.collateral > 0 ? p.notional / p.collateral : 0, markPrice: p.markPrice } : { size: 0, side: reminder.side, leverage: 0, markPrice: 0 };
      })
      .catch(() => null),
  ]);
  return (
    <div className={s.wrap}>
      <nav className="small" aria-label="Breadcrumb">
        <Link className="link" href={`/w/${encodeURIComponent(reminder.wallet)}#positions`}>
          ← Your book
        </Link>
      </nav>
      <RestoreTicket
        reminder={{
          id: reminder.id,
          wallet: reminder.wallet,
          symbol: reminder.symbol,
          subaccountIndex: reminder.subaccountIndex,
          side: reminder.side,
          originalSize: reminder.originalSize,
          cutSize: reminder.cutSize,
          slippageBps: reminder.slippageBps,
          eventTitle: reminder.eventTitle,
          eventShort: reminder.eventShort,
          restoreAt: reminder.restoreAt,
          cutSignature: reminder.cutSignature,
          channel: reminder.target === null ? null : reminder.channel,
        }}
        token={token}
        now={now}
        current={current}
        restored={restored}
        notice={sp.confirmed === "1" ? "confirmed" : sp.cancelled === "1" ? "cancelled" : null}
      />
    </div>
  );
}

function Skeleton() {
  return (
    <div className={s.wrap} aria-busy="true">
      <div className={`card ${s.skel}`} style={{ minHeight: 320 }} />
    </div>
  );
}
