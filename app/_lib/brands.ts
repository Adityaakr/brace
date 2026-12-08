/**
 * Every outside brand Brace names, with its official mark. One list feeds
 * the landing's "Built on" / "Odds from" rows and Data sources cards, and
 * every source, venue and provider label in the app (SourceBadge), so a mark
 * or link is fixed in one place.
 *
 * Marks are local files in public/brands, taken unchanged from each
 * organisation's own site or brand files (only the fill set for a dark page
 * where noted). Raster marks are 64 px WebP (32 px tiles at 2x).
 *   Solana       solana.com/branding, solanaLogoMark.svg
 *   Phoenix      phoenix.trade, phoenix-mark-orange
 *   World        world.xyz, the world-logo favicon (raster only)
 *   Privy        privy.io/brand, the mark of the Privy lockup, in white
 *   Solflare     solflare.com favicon.svg, the flare without its yellow tile, in the
 *                brand yellow (#FFEF46) for a dark page; viewBox cropped to the mark
 *   Phantom      phantom.com favicon.svg, the ghost in brand lilac (#AB9FF2);
 *                viewBox cropped to the mark
 *   Polymarket   docs.polymarket.com brand favicon, corners rounded
 *   Hyperliquid  app.hyperliquid.xyz logo-navbar.svg mark, in brand mint
 *   Kalshi       docs.kalshi.com brand favicon (raster only)
 *   BLS, BEA, Census, ISM, University of Michigan, Federal Reserve, ECB,
 *   Bank of England, Nasdaq, DefiLlama, Deribit, ESPN
 *                each site's own favicon, largest size it serves
 *   Bank of Japan  the emblem from the boj.or.jp header logo
 *   NYSE         the bracket of the NYSE logo on nyse.com, in its ICE blue (#71c5e8)
 *   CoinGlass    coinglass.com's own icon (cdn.coinglasscdn.com/static/icon_200.png), 64 px WebP
 *   Jupiter      jup.ag/favicon.svg, unchanged
 *   Treasury     treasurydirect.gov/images/favicon.svg, unchanged
 *   EIA, Swiss National Bank, Bank of Canada
 *                each site's own favicon or touch icon, 64 px WebP
 */

export interface Brand {
  name: string;
  href: string;
  src: string;
  /** Width of the mark at 18 px tall, from its viewBox (the hero rows). */
  w: number;
  /** The file is a square icon on its own background: fill the tile instead of padding inside it. */
  fill?: boolean;
  /** Tile colour behind a mark drawn for a light page. */
  bg?: string;
}

const b = (name: string, href: string, src: string, w = 18, extra: Partial<Brand> = {}): Brand => ({ name, href, src, w, ...extra });

export const BRANDS = {
  solana: b("Solana", "https://solana.com", "/brands/solana.svg", 21),
  phoenix: b("Phoenix", "https://phoenix.trade", "/brands/phoenix.svg", 16),
  world: b("World", "https://world.xyz", "/brands/world.webp"),
  privy: b("Privy", "https://www.privy.io", "/brands/privy.svg", 14),
  solflare: b("Solflare", "https://solflare.com", "/brands/solflare.svg", 17),
  phantom: b("Phantom", "https://phantom.com", "/brands/phantom.svg", 21),
  polymarket: b("Polymarket", "https://polymarket.com", "/brands/polymarket.svg"),
  hyperliquid: b("Hyperliquid", "https://hyperfoundation.org", "/brands/hyperliquid.svg", 23),
  kalshi: b("Kalshi", "https://kalshi.com", "/brands/kalshi.webp", 18, { fill: true }),
  bls: b("BLS", "https://www.bls.gov", "/brands/bls.webp", 18, { fill: true }),
  bea: b("BEA", "https://www.bea.gov", "/brands/bea.webp"),
  census: b("Census Bureau", "https://www.census.gov", "/brands/census.webp", 18, { fill: true }),
  ism: b("ISM", "https://www.ismworld.org", "/brands/ism.webp", 18, { fill: true }),
  umich: b("University of Michigan", "https://www.sca.isr.umich.edu", "/brands/umich.webp", 18, { fill: true }),
  fed: b("Federal Reserve", "https://www.federalreserve.gov", "/brands/fed.webp", 18, { fill: true }),
  ecb: b("ECB", "https://www.ecb.europa.eu", "/brands/ecb.webp", 18, { bg: "#fff" }),
  boe: b("Bank of England", "https://www.bankofengland.co.uk", "/brands/boe.webp", 18, { fill: true }),
  boj: b("Bank of Japan", "https://www.boj.or.jp/en/", "/brands/boj.webp", 18, { fill: true }),
  nasdaq: b("Nasdaq", "https://www.nasdaq.com", "/brands/nasdaq.webp"),
  nyse: b("NYSE", "https://www.nyse.com", "/brands/nyse.svg"),
  defillama: b("DefiLlama", "https://defillama.com/unlocks", "/brands/defillama.webp"),
  deribit: b("Deribit", "https://www.deribit.com", "/brands/deribit.webp"),
  coinglass: b("CoinGlass", "https://www.coinglass.com", "/brands/coinglass.webp"),
  espn: b("ESPN", "https://www.espn.com", "/brands/espn.webp", 18, { fill: true }),
  jupiter: b("Jupiter", "https://jup.ag", "/brands/jupiter.svg", 19),
  treasury: b("US Treasury", "https://www.treasurydirect.gov", "/brands/treasury.svg"),
  eia: b("EIA", "https://www.eia.gov", "/brands/eia.webp", 18, { bg: "#fff" }),
  snb: b("Swiss National Bank", "https://www.snb.ch", "/brands/snb.webp", 18, { fill: true }),
  boc: b("Bank of Canada", "https://www.bankofcanada.ca", "/brands/boc.webp", 18, { fill: true }),
} satisfies Record<string, Brand>;

export type BrandKey = keyof typeof BRANDS;

/**
 * Source names as the data spells them ("Federal Reserve G.17", "Phoenix
 * market (SPCX)", "DefiLlama unlocks", "TreasuryDirect") mapped to a brand by
 * prefix, longest first so "Bank of England" never falls to a shorter match.
 */
const PREFIXES: [string, BrandKey][] = (
  [
    ["federal reserve", "fed"],
    ["fomc", "fed"],
    ["the fed", "fed"],
    ["fed", "fed"],
    ["bureau of labor statistics", "bls"],
    ["bureau of economic analysis", "bea"],
    ["census", "census"],
    ["university of michigan", "umich"],
    ["umich", "umich"],
    ["european central bank", "ecb"],
    ["treasurydirect", "treasury"],
    ["us treasury", "treasury"],
    ["treasury", "treasury"],
    ["swiss national bank", "snb"],
    ["energy information administration", "eia"],
    ["nyse", "nyse"],
    ["phoenix", "phoenix"],
    ...Object.entries(BRANDS).map(([k, v]) => [v.name.toLowerCase(), k as BrandKey] as [string, BrandKey]),
    ...Object.keys(BRANDS).map((k) => [k, k as BrandKey] as [string, BrandKey]),
  ] as [string, BrandKey][]
).sort((a, b) => b[0].length - a[0].length);

const cache = new Map<string, Brand | null>();

/**
 * The brand behind a source, venue or provider name: a registry key
 * ("polymarket"), a crowd source id, or a display name as the data spells it.
 * Null when Brace has no official mark for it; callers then show the name only.
 * A prefix must end at a word boundary, so "Fedex" is not the Fed.
 */
export function brandFor(name: string | null | undefined): Brand | null {
  if (!name) return null;
  const key = name.trim().toLowerCase();
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let out: Brand | null = null;
  for (const [p, k] of PREFIXES) {
    if (key === p || (key.startsWith(p) && !/[a-z0-9]/.test(key[p.length]))) {
      out = BRANDS[k];
      break;
    }
  }
  cache.set(key, out);
  return out;
}
