/**
 * The venue registry: one long-lived provider per venue per server instance,
 * so caches, coalescing and circuit breakers are shared across requests
 * (Fluid Compute reuses instances). Configuration comes from env:
 *
 *   WORLD_API_KEY           World API key (server-side only); World is live once it is set
 *   BRACE_WORLD=1           enable World's recorded fixtures without a key (dev); BRACE_WORLD=0 switches World off
 *   WORLD_FEE_ACCOUNT       CASH token account for Brace's platform fee (optional)
 *   BRACE_KALSHI=0          switch Kalshi off (default on)
 *   KALSHI_PUBLIC_DISPLAY=0 also switches Kalshi off here: its prices would
 *                           otherwise reach public pages through event odds
 *                           and Hedge/Floor quotes (lib/crowd/config.ts)
 */
import { kalshiPublicDisplay } from "@/lib/crowd/config";
import { DflowProvider } from "./dflow";
import { KalshiProvider } from "./kalshi/provider";
import type { VenueId, VenueStatus } from "./types";
import type { VenueProvider } from "./venue";
import { WorldProvider } from "./world/provider";

export interface Registry {
  kalshi: KalshiProvider;
  world: WorldProvider;
  dflow: DflowProvider;
  /** Providers that can answer reads now (live or fixture), in priority order. */
  active(): VenueProvider[];
  get(id: VenueId): VenueProvider;
  statuses(): VenueStatus[];
}

export function createRegistry(env: Record<string, string | undefined> = process.env, fetchImpl?: typeof fetch): Registry {
  const kalshiOn = env.BRACE_KALSHI !== "0" && kalshiPublicDisplay(env);
  const kalshi = new KalshiProvider({ fetchImpl });
  const world = new WorldProvider({
    enabled: env.BRACE_WORLD === "1" || (!!env.WORLD_API_KEY?.trim() && env.BRACE_WORLD !== "0"),
    apiKey: env.WORLD_API_KEY?.trim() || null,
    feeAccount: env.WORLD_FEE_ACCOUNT || null,
    fetchImpl,
  });
  const dflow = new DflowProvider();
  const all: VenueProvider[] = [kalshi, world, dflow];
  return {
    kalshi,
    world,
    dflow,
    active() {
      return all.filter((p) => {
        if (p.id === "kalshi") return kalshiOn;
        const s = p.status().state;
        return s === "live" || s === "fixture" || s === "down";
      });
    },
    get(id) {
      return id === "kalshi" ? kalshi : id === "world" ? world : dflow;
    },
    statuses() {
      return all.map((p) =>
        p.id === "kalshi" && !kalshiOn
          ? {
              venue: "kalshi",
              state: "disabled",
              execution: "none",
              note: kalshiPublicDisplay(env) ? "Kalshi is switched off." : "Kalshi prices are not shown on public pages (KALSHI_PUBLIC_DISPLAY=0).",
            }
          : p.status(),
      );
    },
  };
}

let shared: Registry | null = null;

/** The process-wide registry. */
export function registry(): Registry {
  shared ??= createRegistry();
  return shared;
}
