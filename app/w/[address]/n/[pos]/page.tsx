import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { allEvents, findEvent, upcomingEvents } from "@/lib/events";
import { getAccount, getMarkets } from "@/lib/phoenix";
import { isAddress } from "@/lib/phoenix/address";
import { flightEnabled, readTradeConfig } from "@/lib/trade/config";
import { findPosition, toTicketSeed } from "@/lib/trade/seed";
import { orderbook, solPrice } from "@/lib/trade/server/phoenix";
import type { Account } from "@/lib/types";
import { requestNow } from "../../../../_lib/time";
import { shortAddr } from "../../../../_lib/format";
import { NeutralizeTicket } from "../../../../_components/trade/NeutralizeTicket";
import s from "../../../../_components/trade/ticket.module.css";

const PLAYS = ["timeout", "shield", "hedge", "floor"] as const;

type Props = PageProps<"/w/[address]/n/[pos]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { pos } = await params;
  const [symbol] = decodeURIComponent(pos).split("-");
  return {
    title: `Neutralize ${symbol}`,
    description: "Price a Timeout, Shield, Hedge or Floor for this position through the next print, then sign it in your own wallet.",
    robots: { index: false },
  };
}

export default function NeutralizePage({ params, searchParams }: Props) {
  return (
    <div className="page">
      <Suspense fallback={<TicketSkeleton />}>
        <Ticket params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function loadAccount(address: string): Promise<{ account: Account; demo: boolean } | { error: string }> {
  if (!isAddress(address)) return { error: "That isn't a Solana wallet address." };
  try {
    return { account: await getAccount(address), demo: false };
  } catch {
    return { error: "Couldn't reach Phoenix to load this wallet. Try again in a moment." };
  }
}

async function Ticket({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const [{ address: raw, pos }, sp] = await Promise.all([params, searchParams]);
  const address = decodeURIComponent(raw).trim();
  // The request time first: Phoenix's account cache reads the clock, which a prerender may not.
  const now = await requestNow();
  const loaded = await loadAccount(address);
  if ("error" in loaded) {
    return (
      <section className={`card card-pad ${s.empty}`} role="alert">
        <h1 className="h2">Couldn&apos;t open this ticket</h1>
        <p className="muted">{loaded.error}</p>
        <Link className="btn" href="/portfolio">
          Open your portfolio
        </Link>
      </section>
    );
  }
  const { account, demo } = loaded;
  const position = findPosition(account, pos);
  if (!position) notFound();

  const config = readTradeConfig();
  const markets = demo ? null : await getMarkets().catch(() => null);
  const market = markets?.get(position.symbol);
  const events = allEvents(markets?.values() ?? [], now);
  const wanted = typeof sp.e === "string" ? findEvent(events, sp.e) : undefined;
  const event = wanted ?? upcomingEvents(events, now)[0] ?? events.at(-1);
  if (!event) notFound();

  const [book, solUsd] = await Promise.all([
    demo ? Promise.resolve(null) : orderbook(config, position.symbol).catch(() => null),
    demo ? Promise.resolve(150) : solPrice(config),
  ]);

  const seed = toTicketSeed({
    account,
    position,
    event,
    takerFee: market?.takerFee ?? 0.00035,
    book,
    builderFeeBps: flightEnabled(config) ? config.builderFeeBps : 0,
    flightRouted: flightEnabled(config),
    defaultSlippageBps: config.defaultSlippageBps,
    maxSlippageBps: config.maxSlippageBps,
    solUsd,
    demo,
  });
  // Two weeks ahead, never fewer than three, as on the book page (the slate runs to 2028).
  const upcoming = upcomingEvents(events, now)
    .filter((e, i) => i < 3 || e.releaseAt <= now + 14 * 86_400_000)
    .slice(0, 6)
    .map((e) => ({ id: e.id, short: e.short, releaseAt: e.releaseAt }));

  return (
    <div className={s.wrap}>
      <nav className="small" aria-label="Breadcrumb">
        <Link className="link" href={`/w/${encodeURIComponent(address)}?e=${event.id}#positions`}>
          ← {demo ? "Demo book" : shortAddr(account.authority)}
        </Link>
      </nav>
      <NeutralizeTicket
        seed={seed}
        serverNow={now}
        events={upcoming}
        initialPlay={PLAYS.find((x) => x === sp.play)}
        initialTarget={typeof sp.lev === "string" && sp.lev !== "" && Number(sp.lev) >= 0 ? Number(sp.lev) : undefined}
      />
    </div>
  );
}

function TicketSkeleton() {
  return (
    <div className={s.wrap} aria-busy="true">
      <div className={`card ${s.skel}`} style={{ minHeight: 120 }} />
      <div className={`card ${s.skel}`} style={{ minHeight: 360 }} />
    </div>
  );
}
