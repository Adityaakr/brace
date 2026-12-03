/**
 * Recorded-shape sample data for World while the API key is pending.
 *
 * These follow the documented response schema (docs.world.xyz metadata
 * OpenAPI, WorldEventsListResponse) so the parser and quote paths are
 * exercised end to end, but the markets, prices and mints are SAMPLES:
 * the provider reports state "fixture" and the gate never lets them be bought.
 */

const HOUR = 3_600_000;
const SAMPLE_MINT = (s: string) => `SAMPLE${s}`.padEnd(44, "x");

function upDownMarket(asset: string, minutes: number, openMs: number, price: number) {
  const stamp = new Date(openMs).toISOString().slice(2, 16).replace(/[-T:]/g, "");
  const eventTicker = `WX${asset}${minutes}M-${stamp}`;
  return {
    ticker: `${eventTicker}-${minutes}`,
    eventTicker,
    marketType: "binary",
    title: `${asset} up or down, ${minutes} minutes`,
    subtitle: "",
    yesSubTitle: "Up",
    noSubTitle: "Down",
    metadata: {},
    disputeWindowSeconds: 0,
    openTime: Math.floor(openMs / 1000),
    closeTime: Math.floor((openMs + minutes * 60_000) / 1000),
    updatedAt: Math.floor(openMs / 1000),
    expirationTime: Math.floor((openMs + minutes * 60_000) / 1000),
    status: "active",
    volume: 120_000_000,
    tradesTotal: 0,
    trades24h: 0,
    uniqueTraders: 0,
    result: "",
    openInterest: 40_000_000,
    fractionalTradingEnabled: true,
    canCloseEarly: false,
    rulesPrimary: { tokens: [] },
    rulesSecondary: { tokens: [] },
    yesBid: (price - 0.01).toFixed(2),
    yesAsk: (price + 0.01).toFixed(2),
    noBid: (1 - price - 0.01).toFixed(2),
    noAsk: (1 - price + 0.01).toFixed(2),
    accounts: {
      CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH: {
        yesMint: SAMPLE_MINT(`${asset}Y`),
        noMint: SAMPLE_MINT(`${asset}N`),
      },
    },
  };
}

/** Hourly SOL and BTC Up/Down windows from one hour ago to 48 hours ahead. */
export function WORLD_FIXTURE_EVENTS(now: number) {
  const start = Math.floor(now / HOUR) * HOUR - HOUR;
  const events = [];
  for (const asset of ["SOL", "BTC"]) {
    for (let i = 0; i < 50; i++) {
      const m = upDownMarket(asset, 60, start + i * HOUR, 0.5);
      events.push({
        ticker: m.eventTicker,
        seriesTicker: `WX${asset}60M`,
        title: m.title,
        subtitle: "",
        tags: ["crypto", "up-or-down", "1h"],
        metadata: {},
        mutuallyExclusive: false,
        category: "crypto",
        strikeDate: m.closeTime,
        markets: [m],
      });
    }
  }
  return { events, cursor: null };
}
