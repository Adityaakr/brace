import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { isAddress } from "@/lib/phoenix";
import { AddressForm } from "../../_components/address-form";
import { Portfolio, rangeOf, tabOf } from "../../_components/portfolio/Portfolio";
import { shortAddr } from "../../_lib/format";
import { requestNow } from "../../_lib/time";

export async function generateMetadata({ params }: PageProps<"/w/[address]">): Promise<Metadata> {
  const { address } = await params;
  const a = decodeURIComponent(address);
  return {
    title: `${shortAddr(a)} on Phoenix`,
    description: "A Phoenix trader's account, read-only: equity, PnL, positions with their liq odds through every upcoming event, and history.",
  };
}

/**
 * Any wallet's Phoenix account, read-only: the same portfolio a signed-in
 * trader sees, minus the funds buttons and Neutralize. Viewing a wallet here
 * does not make it "your book"; only signing in does.
 */
export default function WalletPage({ params, searchParams }: PageProps<"/w/[address]">) {
  return (
    <div className="screen">
      <Suspense fallback={<div className="box" style={{ minHeight: 640 }} aria-busy="true" />}>
        <Body params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Body({ params, searchParams }: PageProps<"/w/[address]">) {
  const [{ address: raw }, sp, now] = await Promise.all([params, searchParams, requestNow()]);
  const address = decodeURIComponent(raw);
  if (address === "demo") redirect("/portfolio");
  if (!isAddress(address)) {
    return (
      <div className="box box-body" role="alert">
        <h1 style={{ margin: "0 0 8px", fontSize: 22 }}>That is not a Solana address</h1>
        <p className="muted small">Paste the wallet that owns the Phoenix account.</p>
        <AddressForm defaultValue={address} compact />
      </div>
    );
  }
  if (address.length < 32) notFound();
  return (
    <>
      <header className="screen-head">
        <div>
          <h1>Wallet {shortAddr(address)}</h1>
          <p>Read-only view of this Phoenix account. Nothing here can move funds.</p>
        </div>
      </header>
      <Suspense fallback={<div className="box" style={{ minHeight: 640 }} aria-busy="true" />}>
        <Portfolio address={address} now={now} tab={tabOf(sp.tab)} range={rangeOf(sp.range)} base={`/w/${encodeURIComponent(address)}`} readOnly />
      </Suspense>
    </>
  );
}
