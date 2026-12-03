/**
 * Crowd odds: Polymarket, Hyperliquid and (behind KALSHI_PUBLIC_DISPLAY)
 * Kalshi, normalised to one shape with source and time labels.
 * Server components: use ./cached. Routes and scripts: use crowd().
 */
export * from "./types";
export { CATALOG, catalogEntry, type CatalogEntry } from "./catalog";
export { crowdSources, crowdTtlMs, kalshiPublicDisplay } from "./config";
export { Crowd, crowd, type SourcePick } from "./service";
export { medianBucket, pct } from "./shape";
