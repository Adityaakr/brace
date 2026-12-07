import { BRANDS, type Brand } from "../../_lib/brands";
import s from "./landing.module.css";

/**
 * Two logo groups under the hero buttons, each with its official mark
 * (sources and files in ./brands.ts): "Trade on" names the two venues
 * trades run on, Phoenix (perps) and World (prediction markets), then the
 * chain and sign-in; "Odds data from" names the read-only prediction-market
 * sources Brace shows prices from, Jupiter first.
 * Files, not inline SVG: the path data would otherwise ship twice (HTML and
 * the RSC payload) ahead of the hero's LCP; as files they cache across
 * visits. Each <img> has a fixed box, so loading never shifts the layout.
 * Kalshi is listed (under "Odds from") only while its prices are public
 * (KALSHI_PUBLIC_DISPLAY), matching the rest of the app.
 */

const H = 18;

const BUILT_ON: Brand[] = [BRANDS.phoenix, BRANDS.world, BRANDS.solana, BRANDS.privy];
const ODDS_FROM: Brand[] = [BRANDS.jupiter, BRANDS.polymarket, BRANDS.hyperliquid, BRANDS.kalshi];

function Group({ id, label, brands }: { id: string; label: string; brands: Brand[] }) {
  return (
    <div className={s.builtOn}>
      <span id={id} className={s.builtOnLabel}>
        {label}
      </span>
      <ul className={s.builtOnList} aria-labelledby={id}>
        {brands.map((b) => (
          <li key={b.name}>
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

export function BuiltOn({ kalshi }: { kalshi: boolean }) {
  const odds = kalshi ? ODDS_FROM : ODDS_FROM.filter((b) => b !== BRANDS.kalshi);
  return (
    <div className={`${s.builtOnRows} rise rise-4`}>
      <Group id="built-on" label="Trade on" brands={BUILT_ON} />
      <Group id="odds-from" label="Odds data from" brands={odds} />
    </div>
  );
}
