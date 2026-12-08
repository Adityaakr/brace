import type { CSSProperties } from "react";
import { BRANDS, type Brand } from "../../_lib/brands";
import s from "./landing.module.css";

/**
 * Two logo groups under the hero buttons, each with its official mark
 * (sources and files in ./brands.ts): "Trade on" names the two venues
 * trades run on, Phoenix (perps) and World (prediction markets), then the
 * chain, sign-in and the wallets that sign (Solflare, Phantom); "Odds data
 * from" names the read-only prediction-market sources Brace shows prices
 * from, Jupiter first. The marks arrive one after another as the last step
 * of the hero's entrance (.enter-each, app/motion.css).
 * Files, not inline SVG: the path data would otherwise ship twice (HTML and
 * the RSC payload) ahead of the hero's LCP; as files they cache across
 * visits. Each <img> has a fixed box, so loading never shifts the layout.
 */

const H = 18;

const BUILT_ON: Brand[] = [BRANDS.phoenix, BRANDS.world, BRANDS.solana, BRANDS.privy, BRANDS.solflare, BRANDS.phantom];
const ODDS_FROM: Brand[] = [BRANDS.jupiter, BRANDS.polymarket, BRANDS.hyperliquid];

function Group({ id, label, brands }: { id: string; label: string; brands: Brand[] }) {
  return (
    <div className={s.builtOn}>
      <span id={id} className={`${s.builtOnLabel} enter`}>
        {label}
      </span>
      <ul className={`${s.builtOnList} enter-each`} aria-labelledby={id}>
        {brands.map((b, k) => (
          <li key={b.name} style={{ "--k": k } as CSSProperties}>
            <a href={b.href} target="_blank" rel="noopener noreferrer" className={s.builtOnItem}>
              {/* eslint-disable-next-line @next/next/no-img-element -- sub-3 KB local marks at a fixed 18 px; the optimiser would only add a hop. */}
              <img src={b.src} alt={b.name} width={b.w} height={H} className={b.fill ? `${s.builtOnMark} ${s.builtOnTile}` : s.builtOnMark} decoding="async" />
              <span aria-hidden="true">{b.name}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BuiltOn() {
  return (
    <div className={`${s.builtOnRows} e5`}>
      <Group id="built-on" label="Trade on" brands={BUILT_ON} />
      <Group id="odds-from" label="Odds data from" brands={ODDS_FROM} />
    </div>
  );
}
