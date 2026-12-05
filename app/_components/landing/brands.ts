/**
 * Every outside brand the landing names, with its official mark. One list
 * feeds both the hero's "Built on" / "Odds from" rows and the Data sources
 * cards, so a mark or link is fixed in one place.
 *
 * Marks are local files in public/brands, taken unchanged from each
 * organisation's own site or brand files (only the fill set for a dark page
 * where noted). Raster marks are 64 px WebP (32 px tiles at 2x).
 *   Solana       solana.com/branding, solanaLogoMark.svg
 *   Phoenix      phoenix.trade, phoenix-mark-orange
 *   World        world.xyz, the world-logo favicon (raster only)
 *   Privy        privy.io/brand, the mark of the Privy lockup, in white
 *   Polymarket   docs.polymarket.com brand favicon, corners rounded
 *   Hyperliquid  app.hyperliquid.xyz logo-navbar.svg mark, in brand mint
 *   Kalshi       docs.kalshi.com brand favicon (raster only)
 *   BLS, BEA, Census, ISM, University of Michigan, Federal Reserve, ECB,
 *   Bank of England, Nasdaq, DefiLlama, Deribit, ESPN
 *                each site's own favicon, largest size it serves
 *   Bank of Japan  the emblem from the boj.or.jp header logo
 *   NYSE         the bracket of the NYSE logo on nyse.com, in its ICE blue (#71c5e8)
 *   CoinGlass    coinglass.com's own icon (cdn.coinglasscdn.com/static/icon_200.png), 64 px WebP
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
} satisfies Record<string, Brand>;
