import s from "./landing.module.css";

/**
 * Two logo groups under the hero trust line, each with its official mark:
 * "Built on" names the networks and services trades run on; "Odds from"
 * names the read-only prediction-market sources Brace shows prices from. Marks are local
 * files in public/brands, taken unchanged from each project's own site or
 * brand files (only the fill set for a dark page where noted):
 *   Solana       solana.com/branding, solanaLogoMark.svg
 *   Phoenix      phoenix.trade, phoenix-mark-orange
 *   World        world.xyz, the world-logo favicon (raster only)
 *   Privy        privy.io/brand, the mark of the Privy lockup, in white
 *   Polymarket   docs.polymarket.com brand favicon, corners rounded
 *   Hyperliquid  app.hyperliquid.xyz logo-navbar.svg mark, in brand mint
 *   Kalshi       docs.kalshi.com brand favicon (raster only)
 * Files, not inline SVG: the path data would otherwise ship twice (HTML and
 * the RSC payload) ahead of the hero's LCP; as files they cache across
 * visits. Each <img> has a fixed box, so loading never shifts the layout.
 * Kalshi is listed (under "Odds from") only while its prices are public
 * (KALSHI_PUBLIC_DISPLAY), matching the rest of the app.
 */

const H = 18;

interface Brand {
  name: string;
  href: string;
  src: string;
  /** Width of the mark at 18 px tall, from its viewBox. */
  w: number;
  tile?: boolean;
}

const BUILT_ON: Brand[] = [
  { name: "Solana", href: "https://solana.com", src: "/brands/solana.svg", w: 21 },
  { name: "Phoenix", href: "https://phoenix.trade", src: "/brands/phoenix.svg", w: 16 },
  { name: "World", href: "https://world.xyz", src: "/brands/world.webp", w: H },
  { name: "Privy", href: "https://www.privy.io", src: "/brands/privy.svg", w: 14 },
];

const ODDS_FROM: Brand[] = [
  { name: "Polymarket", href: "https://polymarket.com", src: "/brands/polymarket.svg", w: H },
  { name: "Hyperliquid", href: "https://hyperfoundation.org", src: "/brands/hyperliquid.svg", w: 23 },
  { name: "Kalshi", href: "https://kalshi.com", src: "/brands/kalshi.webp", w: H, tile: true },
];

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
              <img src={b.src} alt={b.name} width={b.w} height={H} className={b.tile ? `${s.builtOnMark} ${s.builtOnTile}` : s.builtOnMark} decoding="async" />
              <span aria-hidden="true">{b.name}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BuiltOn({ kalshi }: { kalshi: boolean }) {
  const odds = kalshi ? ODDS_FROM : ODDS_FROM.filter((b) => b.name !== "Kalshi");
  return (
    <div className={`${s.builtOnRows} rise rise-4`}>
      <Group id="built-on" label="Built on" brands={BUILT_ON} />
      <Group id="odds-from" label="Odds from" brands={odds} />
    </div>
  );
}
