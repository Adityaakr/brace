import type { Metadata } from "next";
import Link from "next/link";
import { AddressForm } from "../_components/address-form";
import { Icon } from "../_components/Icon";
import { WalletMenu } from "../_components/trade/WalletMenu";
import { demoView } from "../_lib/data";
import { band, fmtLev, fmtProb } from "../_lib/format";
import s from "./risk.module.css";

export const metadata: Metadata = {
  title: "My risk",
  description: "Paste any Solana wallet and see the modeled odds each scheduled event liquidates each Phoenix position. No login.",
};

export default function RiskPage() {
  const { wallet, exposures } = demoView();
  const x = exposures[0]!;
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">My risk</span>
          <h1>
            Your book, <span className="dim">through every print.</span>
          </h1>
          <p>
            Paste the wallet that owns your Phoenix account. Brace reads its positions from Phoenix&apos;s public API: nothing to sign, nothing to
            connect. Phantom, Solflare and Backpack links work too.
          </p>
        </div>
      </header>
      <div className={s.grid}>
        <section className="card card-pad stack" style={{ "--gap": "14px" } as React.CSSProperties} aria-labelledby="paste-h">
          <h2 id="paste-h" className="h3">
            Check a wallet
          </h2>
          <AddressForm />
          <div className="row wrap" style={{ "--gap": "10px" } as React.CSSProperties}>
            <span className="small faint">Or connect it, and Brace remembers it on this device:</span>
            <WalletMenu primary={false} />
          </div>
        </section>
        <Link href="/w/demo?tour=1" className={`card ${s.demo}`}>
          <span className="small faint row" style={{ "--gap": "8px" } as React.CSSProperties}>
            <Icon name="play" size={14} /> No positions? Take the 30-second tour
          </span>
          <span className={s.demoTitle}>The demo book</span>
          <ul className={s.demoRows}>
            {wallet.positions.map((p) => {
              const o = x.odds.find((q) => q.market === p.market && q.side === p.side);
              return (
                <li key={p.id}>
                  <span>
                    {p.market} <span className="faint">{p.side}</span> <span className="num faint">{fmtLev(p.leverage)}</span>
                  </span>
                  <span className="num" data-band-text={o ? band(o.withEvent) : undefined}>
                    {o ? fmtProb(o.withEvent) : "—"}
                  </span>
                </li>
              );
            })}
          </ul>
          <span className="tiny faint">Liq odds through {x.event.phrase}, modeled</span>
        </Link>
      </div>
    </div>
  );
}
