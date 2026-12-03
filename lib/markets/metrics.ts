/**
 * Process-wide counters for the markets layer: upstream calls, cache hits,
 * retries, failures and bytes, per host. Cheap (plain integer adds), so they
 * stay on in production and feed /api/markets/status and docs/PERF.md.
 *
 * A `Meter` scopes counts to one unit of work (one quote, one alert run) so
 * callers can report "API calls per quote" without diffing global state.
 */

export interface HostCounters {
  calls: number;
  cacheHits: number;
  staleServed: number;
  coalesced: number;
  retries: number;
  failures: number;
  bytes: number;
  ms: number;
}

const zero = (): HostCounters => ({
  calls: 0,
  cacheHits: 0,
  staleServed: 0,
  coalesced: 0,
  retries: 0,
  failures: 0,
  bytes: 0,
  ms: 0,
});

const hosts = new Map<string, HostCounters>();

export function counters(host: string): HostCounters {
  let c = hosts.get(host);
  if (!c) {
    c = zero();
    hosts.set(host, c);
  }
  return c;
}

export function snapshot(): Record<string, HostCounters & { hitRate: number }> {
  const out: Record<string, HostCounters & { hitRate: number }> = {};
  for (const [h, c] of hosts) {
    const reads = c.calls + c.cacheHits + c.coalesced;
    out[h] = { ...c, hitRate: reads ? (c.cacheHits + c.coalesced) / reads : 0 };
  }
  return out;
}

export function resetCounters(): void {
  hosts.clear();
}

/** Counts for one unit of work. Pass it down through provider calls. */
export class Meter {
  upstreamCalls = 0;
  cacheHits = 0;
  bytes = 0;
  private readonly started = performance.now();

  elapsed(): number {
    return Math.round((performance.now() - this.started) * 10) / 10;
  }

  summary(): { upstreamCalls: number; cacheHits: number; ms: number } {
    return { upstreamCalls: this.upstreamCalls, cacheHits: this.cacheHits, ms: this.elapsed() };
  }
}
