import type { Metadata } from "next";
import { Suspense } from "react";
import { AddressForm } from "../_components/address-form";
import { SignInButton } from "../_components/auth/SignInButton";
import { Portfolio, rangeOf, tabOf } from "../_components/portfolio/Portfolio";
import { savedBookAddress } from "../_lib/book";
import { requestNow } from "../_lib/time";
import s from "./page.module.css";

export const metadata: Metadata = {
  title: "Portfolio",
  description: "Your Phoenix account: equity, PnL, volume, fees and funding, positions with their liq odds through every upcoming event, open orders, balances and history.",
};

export default function PortfolioPage({ searchParams }: PageProps<"/portfolio">) {
  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>Portfolio</h1>
          <p>Your Phoenix account, live: equity and PnL, every position with its odds through the events ahead, and the full history.</p>
        </div>
      </header>
      <Suspense fallback={<div className="box" style={{ minHeight: 640 }} aria-busy="true" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: PageProps<"/portfolio">["searchParams"] }) {
  const [now, sp, address] = await Promise.all([requestNow(), searchParams, savedBookAddress()]);
  if (!address) return <SignedOut />;
  const action = sp.action === "deposit" || sp.action === "withdraw" || sp.action === "transfer" ? sp.action : null;
  return <Portfolio address={address} now={now} tab={tabOf(sp.tab)} range={rangeOf(sp.range)} base="/portfolio" readOnly={false} action={action} />;
}

function SignedOut() {
  return (
    <div className={s.out}>
      <section className={`box ${s.cta}`} aria-labelledby="po-h">
        <h2 id="po-h">Sign in to see your account</h2>
        <p className="muted">
          Email, Google or X gets you a Solana wallet in seconds; Phantom, Solflare and Backpack work too. Brace reads your Phoenix account and quotes every position
          through every event ahead. You sign every transaction; Brace never holds a key.
        </p>
        <SignInButton label="Sign in" />
      </section>
      <section className={`box ${s.paste}`} aria-labelledby="pw-h">
        <h2 id="pw-h">Or look at any wallet, read-only</h2>
        <p className="small muted">Paste a Solana address that trades on Phoenix: its positions, PnL, history and event risk, nothing to sign.</p>
        <AddressForm compact />
      </section>
    </div>
  );
}
