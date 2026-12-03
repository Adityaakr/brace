/**
 * "My risk" across venues: one wallet's open perp positions on Phoenix,
 * Jupiter Perps, Pacifica, BULK and Bullet, normalised to VenuePosition.
 *
 *   portfolio(address, { venues })   every venue in parallel; one failing venue
 *                                    is reported in its snapshot, never thrown
 *   venues().read(venue, address)    one venue
 *
 * Each venue has its own HttpClient (15 s fresh cache like Phoenix accounts,
 * 5 min stale-on-error, coalescing, breaker); Pacifica marks are one shared
 * read per 10 s for all wallets. Phoenix goes through lib/phoenix (its 429
 * backoff and owner resolution) rather than a second client.
 */
import { HttpClient, mapLimit, UpstreamError } from "@/lib/markets/http";
import type { Meter } from "@/lib/markets/metrics";
import { getAccount } from "@/lib/phoenix/trader";
import type { Account } from "@/lib/types";
import { parseBulk, parseBullet, parseJupiterPerps, parsePacifica, parsePacificaEquity, parsePacificaMarks } from "./parse";
import { VENUES, type Portfolio, type Venue, type VenuePosition, type VenueSnapshot } from "./types";

export * from "./types";
export { JUPITER_MARKETS, parseBulk, parseBullet, parseJupiterPerps, parsePacifica } from "./parse";

export const URLS = {
  jupiter: "https://perps-api.jup.ag/v1/positions",
  pacifica: "https://api.pacifica.fi/api/v1",
  bulk: "https://mainnet-api1.bulk.trade/api/v1/account",
  bullet: "https://tradingapi.bullet.xyz/fapi/v3/account",
} as const;

/** Bullet rejects default script user agents. */
const UA = { "user-agent": "brace/1.0 (+https://brace-beta.vercel.app)" };
const ACCOUNT_TTL_MS = 15_000;
const STALE_MS = 5 * 60_000;
/** "No account here" is remembered this long, so empty venues cost no calls on a warm page. */
const MISSING_TTL_MS = 60_000;

export interface VenueServiceOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Phoenix reader; defaults to lib/phoenix getAccount. */
  phoenix?: (address: string) => Promise<Account>;
}

export function fromPhoenix(a: Account): VenuePosition[] {
  return a.positions.map((p) => ({
    venue: "phoenix",
    id: `phoenix:${p.id}`,
    symbol: p.symbol,
    venueSymbol: p.symbol,
    side: p.side,
    sizeUsd: p.notional,
    size: p.size,
    entry: p.entryPrice,
    mark: p.markPrice,
    liq: p.phoenixLiquidationPrice,
    ...(p.phoenixLiquidationPrice === null ? { liqNote: "Phoenix reports none; Brace computes its own" } : {}),
    leverage: p.leverage,
    marginMode: p.marginMode,
    collateralUsd: p.collateral,
    unrealizedPnl: p.unrealizedPnl,
  }));
}

export class VenueService {
  private readonly now: () => number;
  private readonly clients: Record<Exclude<Venue, "phoenix">, HttpClient>;
  private readonly phoenix: (address: string) => Promise<Account>;
  private readonly missing = new Map<string, number>();

  constructor(opts: VenueServiceOptions = {}) {
    this.now = opts.now ?? Date.now;
    const mk = (host: string) => new HttpClient({ host, fetchImpl: opts.fetchImpl, timeoutMs: 6000, retries: 2, maxEntries: 500, now: opts.now, sleep: opts.sleep });
    this.clients = {
      "jupiter-perps": mk("perps-api.jup.ag"),
      pacifica: mk("api.pacifica.fi"),
      bulk: mk("mainnet-api1.bulk.trade"),
      bullet: mk("tradingapi.bullet.xyz"),
    };
    this.phoenix = opts.phoenix ?? ((a) => getAccount(a));
  }

  /** One venue; never throws: failures land in `error`. */
  async read(venue: Venue, address: string, meter?: Meter): Promise<VenueSnapshot> {
    const base = { venue, address, asOf: this.now() };
    const key = `${venue} ${address}`;
    if ((this.missing.get(key) ?? 0) > this.now()) {
      if (meter) meter.cacheHits++;
      return { ...base, positions: [], equityUsd: null, empty: true };
    }
    try {
      const r = await this.fetch(venue, address, meter);
      return { ...base, ...r, empty: r.equityUsd === null && r.positions.length === 0 };
    } catch (e) {
      if (e instanceof UpstreamError && e.status === 404) {
        if (this.missing.size > 5000) this.missing.clear();
        this.missing.set(key, this.now() + MISSING_TTL_MS);
        return { ...base, positions: [], equityUsd: null, empty: true };
      }
      return { ...base, positions: [], equityUsd: null, empty: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  private async fetch(venue: Venue, address: string, meter?: Meter): Promise<{ positions: VenuePosition[]; equityUsd: number | null }> {
    const a = encodeURIComponent(address);
    switch (venue) {
      case "phoenix": {
        const acct = await this.phoenix(address);
        return { positions: fromPhoenix(acct), equityUsd: acct.empty ? null : acct.totalEquity };
      }
      case "jupiter-perps":
        return this.clients["jupiter-perps"].json({ url: `${URLS.jupiter}?walletAddress=${a}`, ttlMs: ACCOUNT_TTL_MS, staleMs: STALE_MS, parse: (raw) => parseJupiterPerps(raw, address), meter });
      case "pacifica": {
        const c = this.clients.pacifica;
        const [raw, equityUsd, marks] = await Promise.all([
          c.json({ url: `${URLS.pacifica}/positions?account=${a}`, ttlMs: ACCOUNT_TTL_MS, staleMs: STALE_MS, parse: (x) => x, meter }),
          c.json({ url: `${URLS.pacifica}/account?account=${a}`, ttlMs: ACCOUNT_TTL_MS, staleMs: STALE_MS, parse: parsePacificaEquity, meter }).catch((e: unknown) => {
            if (e instanceof UpstreamError && e.status === 404) throw e; // no Pacifica account
            return null;
          }),
          c.json({ url: `${URLS.pacifica}/info/prices`, ttlMs: 10_000, staleMs: STALE_MS, parse: parsePacificaMarks, meter }),
        ]);
        return { positions: parsePacifica(raw, address, marks, equityUsd), equityUsd };
      }
      case "bulk":
        return this.clients.bulk.json({ url: URLS.bulk, key: `bulk ${address}`, method: "POST", body: { type: "fullAccount", user: address }, ttlMs: ACCOUNT_TTL_MS, staleMs: STALE_MS, parse: (raw) => parseBulk(raw, address), meter });
      case "bullet":
        return this.clients.bullet.json({ url: `${URLS.bullet}?address=${a}`, headers: UA, ttlMs: ACCOUNT_TTL_MS, staleMs: STALE_MS, parse: (raw) => parseBullet(raw, address), meter });
    }
  }

  /** Every requested venue in parallel (at most 5 in flight). */
  async portfolio(address: string, opts: { venues?: Venue[]; meter?: Meter } = {}): Promise<Portfolio> {
    const snaps = await mapLimit(opts.venues ?? VENUES, 5, (v) => this.read(v, address, opts.meter));
    const positions = snaps.flatMap((s) => s.positions).sort((x, y) => y.sizeUsd - x.sizeUsd);
    return { address, asOf: this.now(), venues: snaps, positions, totalSizeUsd: positions.reduce((a, p) => a + p.sizeUsd, 0) };
  }
}

let shared: VenueService | null = null;
export function venues(): VenueService {
  shared ??= new VenueService();
  return shared;
}

export function portfolio(address: string, opts?: { venues?: Venue[]; meter?: Meter }): Promise<Portfolio> {
  return venues().portfolio(address, opts);
}
