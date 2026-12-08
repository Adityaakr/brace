import type { Metadata } from "next";
import Link from "next/link";
import { REPO } from "../_lib/changelog";
import s from "./terms.module.css";

export const metadata: Metadata = {
  title: "Terms and privacy",
  description: "How Brace Markets works with your wallet, what it stores, and what its numbers are and are not.",
};

/** Plain-language terms and privacy. Static: prerendered with the shell. */
export default function TermsPage() {
  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>Terms and privacy</h1>
          <p>In plain words: what Brace Markets is, what it does with your wallet, and what it keeps.</p>
        </div>
      </header>

      <div className={s.grid}>
        <nav className={`box ${s.toc}`} aria-label="On this page">
          <a href="#what">What Brace Markets is</a>
          <a href="#keys">Your wallet and keys</a>
          <a href="#odds">Odds and data</a>
          <a href="#risk">Trading risk</a>
          <a href="#privacy">Privacy</a>
          <a href="#contact">Changes and contact</a>
        </nav>

        <article className={`box box-body ${s.doc}`}>
          <section id="what">
            <h2>What Brace Markets is</h2>
            <p>
              Brace Markets is an interface to Phoenix perpetual futures on Solana. It shows live markets, an events calendar and the odds each event puts on
              a position, and it builds orders, deposits and withdrawals for you to sign. Brace is not a broker, exchange or custodian; trades settle
              on Phoenix, on-chain.
            </p>
          </section>

          <section id="keys">
            <h2>Your wallet and keys</h2>
            <p>
              Brace never holds a private key and cannot move funds. Every transaction is built and simulated on Solana mainnet first, shown to you
              with its fees, and only sent once your wallet signs it.
            </p>
            <p>
              Sign-in with email, Google or X is provided by Privy, which creates a self-custodial embedded Solana wallet for you; Privy&apos;s own terms
              and security model apply to that wallet. You can also connect a wallet you already use (Phantom, Solflare, Backpack). Either way the
              signature is yours.
            </p>
          </section>

          <section id="odds">
            <h2>Odds and data</h2>
            <p>
              Liquidation odds are modeled: a random walk at each market&apos;s volatility plus the expected move of the release, over its window. They
              are estimates, not promises, and not advice. Brace publishes how they score against what happened on the{" "}
              <Link href="/receipts" className="link">
                receipts
              </Link>{" "}
              and{" "}
              <Link href="/calibration" className="link">
                accuracy
              </Link>{" "}
              pages. Crowd odds are public quotes from prediction markets, shown as their venues report them. Market data comes from Phoenix&apos;s
              public API and may lag or be unavailable.
            </p>
          </section>

          <section id="risk">
            <h2>Trading risk</h2>
            <p>
              Leveraged perpetuals can lose more than a position&apos;s margin in fast markets, and scheduled releases are when markets move fastest.
              Only trade what you can afford to lose, and check that trading perps is allowed where you live. You are responsible for every
              transaction you sign.
            </p>
          </section>

          <section id="privacy">
            <h2>Privacy</h2>
            <ul>
              <li>
                <strong>No account database.</strong> Brace does not keep a user table. When you sign in, it remembers your public wallet address in
                a first-party cookie and your browser&apos;s storage so pages can show your positions; signing out clears both.
              </li>
              <li>
                <strong>On your device.</strong> Your watchlist is kept in your browser&apos;s local storage and never sent to Brace.
              </li>
              <li>
                <strong>Alerts.</strong> If you turn alerts on, Brace stores only what that channel needs (an email address, a browser push endpoint
                or a Telegram chat id), the public wallet address to watch and your alert settings. No names, IP addresses or positions. Every alert
                carries an unsubscribe link, which deletes the subscription.
              </li>
              <li>
                <strong>Sign-in.</strong> Privy processes the email or social login you choose to create your wallet. Brace receives your wallet
                address, not your password.
              </li>
              <li>
                <strong>Public data.</strong> Phoenix accounts are public on Solana. Brace reads them the way any explorer can, and the board and
                receipts aggregate positions without naming wallets.
              </li>
              <li>
                <strong>Hosting.</strong> Brace runs on Vercel, which keeps standard request logs for operating the service.
              </li>
            </ul>
          </section>

          <section id="contact">
            <h2>Changes and contact</h2>
            <p>
              Brace is open source. Changes to these terms are visible in the{" "}
              <a href={REPO} className="link" target="_blank" rel="noreferrer">
                repository history
              </a>
              , and questions or issues go there too.
            </p>
          </section>
        </article>
      </div>
    </div>
  );
}
