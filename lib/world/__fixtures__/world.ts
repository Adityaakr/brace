/**
 * World responses in the documented shapes (Metadata and Order OpenAPI specs,
 * docs.world.xyz, read 2026-12-05). Prices are nullable decimal strings,
 * amounts 6-decimal integer strings, times Unix seconds. The Fed brackets
 * match what world.xyz showed for WXFEDTARGET-26DEC on Dec 5: 25 bps
 * increase 96%, no change 3%, 50+ bps increase 2%, two cut brackets.
 */
import { CASH_MINT } from "../config";

const s = (ms: number) => Math.floor(ms / 1000);
const FED_AT = Date.UTC(2026, 11, 9, 19, 0);

const fedMarket = (n: number, label: string, yesBid: string | null, yesAsk: string | null, oi: number) => ({
  ticker: `WXFEDTARGET-26DEC-${n}`,
  eventTicker: "WXFEDTARGET-26DEC",
  marketType: "binary",
  // As World sends it (checked 2026-12-08): the bracket in `title`, bare Yes/No subtitles.
  title: label,
  subtitle: "",
  yesSubTitle: "Yes",
  noSubTitle: "No",
  metadata: {},
  disputeWindowSeconds: 3600,
  openTime: s(Date.UTC(2026, 10, 1)),
  closeTime: s(FED_AT),
  updatedAt: s(Date.UTC(2026, 11, 5)),
  expirationTime: s(FED_AT + 86_400_000),
  status: "active",
  // Base units (6 decimals), as World sends them: $912.50.
  volume: 912_500_000,
  volumeFp: "912500000",
  tradesTotal: 40,
  trades24h: 3,
  uniqueTraders: 19,
  result: "",
  openInterest: oi * 1_000_000,
  openInterestFp: String(oi * 1_000_000),
  fractionalTradingEnabled: true,
  canCloseEarly: false,
  rulesPrimary: {},
  rulesSecondary: {},
  yesBid,
  yesAsk,
  noBid: yesAsk ? (1 - Number(yesAsk)).toFixed(8) : null,
  noAsk: yesBid ? (1 - Number(yesBid)).toFixed(8) : null,
  accounts: {
    [CASH_MINT]: {
      marketLedger: `Ledger${n}1111111111111111111111111111111111`,
      yesMint: `YesMint${n}111111111111111111111111111111111`,
      noMint: `NoMint${n}1111111111111111111111111111111111`,
      isInitialized: true,
      redemptionStatus: null,
    },
  },
});

/** GET /api/v1/event/WXFEDTARGET-26DEC?withNestedMarkets=true (listed in World's order, not by hawkishness). */
export const FED_EVENT = {
  ticker: "WXFEDTARGET-26DEC",
  seriesTicker: "WXFEDTARGET",
  title: "FOMC December 9, 2026",
  subtitle: "Fed target rate decision",
  tags: ["economics", "fed"],
  metadata: {},
  mutuallyExclusive: true,
  strikeDate: s(FED_AT),
  volume: 4_100_000_000,
  openInterest: 3_100_250_000,
  openInterestFp: "3100250000",
  trades24h: 6,
  markets: [
    fedMarket(1, "25 bps increase", "0.95000000", "0.97000000", 2500),
    fedMarket(2, "No change", "0.02000000", "0.04000000", 300),
    fedMarket(3, "50+ bps increase", "0.01500000", "0.02200000", 250),
    fedMarket(4, "25 bps cut", "0.00200000", "0.00800000", 40),
    fedMarket(5, "50+ bps cut", null, "0.00500000", 10),
  ],
};

/** GET /api/v1/market/{ticker}/orderbook: top of book per side. */
export const ORDERBOOK = (askQty: number, ask = 0.022) => ({
  yesMint: "YesMint3111111111111111111111111111111111",
  noMint: "NoMint31111111111111111111111111111111111",
  status: "active",
  yes: { ts: s(Date.UTC(2026, 11, 5)), slotId: 1, ask, askQty, bid: 0.015, bidQty: 300 },
  no: { ts: s(Date.UTC(2026, 11, 5)), slotId: 1, ask: 0.5, askQty: 80, bid: 0.48, bidQty: 50 },
});

/** GET /api/v1/events?seriesTicker=WXSOL60M&status=active: hourly SOL Up/Down rounds around a release. */
export const SOL_ROUNDS = (releaseAt: number) => {
  const hour = Math.floor(releaseAt / 3_600_000) * 3_600_000;
  const round = (open: number, n: number) => ({
    ticker: `WXSOL60M-R${n}`,
    seriesTicker: "WXSOL60M",
    title: `SOL Up or Down, round ${n}`,
    subtitle: "",
    tags: ["crypto"],
    metadata: {},
    mutuallyExclusive: false,
    markets: [
      {
        ...fedMarket(10 + n, "Up", "0.49000000", "0.51000000", 1),
        ticker: `WXSOL60M-R${n}-1`,
        eventTicker: `WXSOL60M-R${n}`,
        title: "SOL Up or Down",
        yesSubTitle: "Up",
        noSubTitle: "Down",
        openTime: s(open),
        closeTime: s(open + 3_600_000),
      },
    ],
  });
  return { events: [round(hour - 3_600_000, 1), round(hour, 2), round(hour + 3_600_000, 3)] };
};

/** GET /order: 6-decimal integer strings. */
export const ORDER = (inUsd: number, outContracts: number, tx: string | null = null) => ({
  inputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  inAmount: String(Math.round(inUsd * 1e6)),
  outputMint: "YesMint3111111111111111111111111111111111",
  outAmount: String(Math.round(outContracts * 1e6)),
  otherAmountThreshold: String(Math.round(outContracts * 0.99 * 1e6)),
  minOutAmount: String(Math.round(outContracts * 0.99 * 1e6)),
  slippageBps: 100,
  priceImpactPct: "0.4",
  contextSlot: 123,
  executionMode: "sync",
  transactionVersion: "v0",
  ...(tx ? { transaction: tx, lastValidBlockHeight: 456 } : {}),
});

/** GET /api/v1/positions?wallet= */
export const POSITIONS = {
  positions: [
    {
      marketTicker: "WXFEDTARGET-26DEC-3",
      eventTicker: "WXFEDTARGET-26DEC",
      marketTitle: "FOMC December 9, 2026: 50+ bps increase",
      shortTitle: "FED",
      outcome: "yes",
      outcomeMint: "YesMint3111111111111111111111111111111111",
      settlementMint: CASH_MINT,
      size: "25000000",
      avgEntryPrice: "0.022",
      costBasisUsd: "550000",
      status: "active",
      markPrice: "0.0185",
      marketValueUsd: "462500",
      unrealizedPnlUsd: "-87500",
      unrealizedPnlPercent: "-15.9",
      imageUrl: null,
    },
    { marketTicker: "X", eventTicker: "X", marketTitle: "dust", shortTitle: "", outcome: "no", outcomeMint: "M", settlementMint: CASH_MINT, size: "0", avgEntryPrice: "0", costBasisUsd: "0", status: "active" },
  ],
};

/** GET /api/v1/event/{ticker}/percentage-history */
export const HISTORY = {
  eventTicker: "WXFEDTARGET-26DEC",
  markets: [
    { ticker: "WXFEDTARGET-26DEC-1", yesMint: "a", noMint: "b", points: [{ ts: s(Date.UTC(2026, 11, 4)), percentage: 0.93 }, { ts: s(Date.UTC(2026, 11, 5)), percentage: 0.96 }] },
  ],
};

export interface WorldMock {
  fetch: typeof fetch;
  calls: { url: string; method: string; headers: Record<string, string>; body: string | null }[];
  route(re: RegExp, status: number, body: unknown): void;
}

/** A fetch stand-in serving World routes; unknown URLs answer 404 like World. */
export function worldMock(routes: [RegExp, number, unknown][] = []): WorldMock {
  const table = [...routes];
  const calls: WorldMock["calls"] = [];
  const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers = Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    calls.push({ url, method: init?.method ?? "GET", headers, body: typeof init?.body === "string" ? init.body : null });
    for (const [re, status, body] of table) if (re.test(url)) return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    return new Response(JSON.stringify({ code: "not_found", msg: "not found" }), { status: 404 });
  };
  return { fetch: impl as typeof fetch, calls, route: (re, status, body) => table.unshift([re, status, body]) };
}
