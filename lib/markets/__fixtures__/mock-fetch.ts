/**
 * A fetch stand-in for tests: serves recorded Kalshi responses by URL and
 * counts calls. Unknown URLs get a 404 like the real API.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("./kalshi", import.meta.url));
const load = (f: string) => readFileSync(join(dir, f), "utf8");

const ROUTES: [RegExp, string][] = [
  [/\/events\/KXFEDDECISION-26DEC\b/, "fed-26dec.json"],
  [/\/events\/KXPAYROLLS-26NOV\b/, "payrolls-26nov.json"],
  [/\/events\/KXCPIYOY-26NOV\b/, "cpi-26nov.json"],
  [/\/events\/KXSOLD-26DEC0417\b/, "sold-26dec0417.json"],
  [/\/events\/KXSOLD-26DEC0410\b/, "sold-26dec0410.json"],
  [/\/events\/KXSOLMINMON-SOL-26DEC31\b/, "solmin-26dec31.json"],
  [/\/markets\/[^/]+\/orderbook/, "ob-fed-h26.json"],
];

export interface MockFetch {
  fetch: typeof fetch;
  calls: string[];
  /** Override a URL pattern with a status/body, e.g. to simulate outages. */
  override(re: RegExp, status: number, body?: string, headers?: Record<string, string>): void;
}

export function mockFetch(): MockFetch {
  const calls: string[] = [];
  const overrides: [RegExp, number, string, Record<string, string>][] = [];
  const impl = async (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    for (const [re, status, body, headers] of overrides) if (re.test(url)) return new Response(body, { status, headers });
    // Ladder reads: /markets?event_ticker=X&status=open → the event's active markets.
    const lm = /\/markets\?event_ticker=([^&]+)&status=open/.exec(url);
    if (lm) {
      const route = ROUTES.find(([re]) => re.test(`/events/${decodeURIComponent(lm[1])}`));
      if (!route) return new Response(JSON.stringify({ markets: [], cursor: "" }), { status: 200 });
      const d = JSON.parse(load(route[1]));
      const markets = (d.event.markets ?? d.markets).filter((m: { status: string }) => m.status === "active");
      return new Response(JSON.stringify({ markets, cursor: "" }), { status: 200 });
    }
    // Orderbooks for any market: build a book from the event fixture's top of book.
    for (const [re, file] of ROUTES) if (re.test(url)) return new Response(orderbookFor(url) ?? load(file), { status: 200 });
    return new Response(JSON.stringify({ error: { code: "not_found" } }), { status: 404 });
  };
  return {
    fetch: impl as typeof fetch,
    calls,
    override(re, status, body = "{}", headers = {}) {
      overrides.unshift([re, status, body, headers]);
    },
  };
}

let marketIndex: Map<string, Record<string, string>> | null = null;

/**
 * For /markets/{ticker}/orderbook, synthesise a 3-level book from the
 * recorded top of book (the real H26 book is used for that ticker).
 */
function orderbookFor(url: string): string | null {
  const m = /\/markets\/([^/]+)\/orderbook/.exec(url);
  if (!m) return null;
  const ticker = decodeURIComponent(m[1]);
  if (ticker === "KXFEDDECISION-26DEC-H26") return null;
  if (!marketIndex) {
    marketIndex = new Map();
    for (const f of ["fed-26dec.json", "payrolls-26nov.json", "cpi-26nov.json", "sold-26dec0417.json", "sold-26dec0410.json", "solmin-26dec31.json"]) {
      const d = JSON.parse(load(f));
      for (const mk of d.event.markets ?? d.markets) marketIndex.set(mk.ticker, mk);
    }
  }
  const mk = marketIndex.get(ticker);
  if (!mk) return JSON.stringify({ orderbook_fp: { yes_dollars: [], no_dollars: [] } });
  const yesBid = Number(mk.yes_bid_dollars);
  const noBid = Number(mk.no_bid_dollars);
  const lv = (p: number, sizes: number[]) =>
    p > 0 ? sizes.map((s, i) => [Math.max(0.01, p - i * 0.01).toFixed(4), String(s)]).reverse() : [];
  return JSON.stringify({ orderbook_fp: { yes_dollars: lv(yesBid, [200, 500, 1000]), no_dollars: lv(noBid, [200, 500, 1000]) } });
}
