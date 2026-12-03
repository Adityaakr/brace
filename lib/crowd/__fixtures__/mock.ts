/**
 * Serves the recorded crowd fixtures (live responses from 2026-12-03,
 * trimmed to the fields Brace reads) by URL, counting calls per host.
 * To re-record, fetch the same URLs (docs/DATA.md lists them) and trim.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL(".", import.meta.url));
export const loadFixture = (f: string) => readFileSync(join(dir, f), "utf8");

/** When the fixtures were recorded. */
export const RECORDED_AT = Date.UTC(2026, 11, 3, 16, 0);

const SERIES: Record<string, string> = {
  "35": "pm-fed.json",
  "10007": "pm-cpi.json",
  "10028": "pm-jobs.json",
  "10170": "pm-sol-week.json",
  "10472": "pm-boe.json",
  "10017": "pm-eth-month-series.json",
  "11225": "pm-avgo.json",
};

export interface CrowdMock {
  fetch: typeof fetch;
  calls: string[];
  /** Make every URL matching `re` answer `status` from now on. */
  fail(re: RegExp, status: number): void;
}

export function crowdMock(): CrowdMock {
  const calls: string[] = [];
  const failures: [RegExp, number][] = [];
  const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const body = typeof init?.body === "string" ? init.body : "";
    calls.push(body ? `${url} ${body}` : url);
    for (const [re, status] of failures) if (re.test(url)) return new Response("upstream down", { status });
    const ok = (f: string) => new Response(loadFixture(f), { status: 200 });
    if (url.includes("hyperliquid.xyz/info")) {
      if (body.includes("outcomeMeta")) return ok("hl-outcomeMeta.json");
      if (body.includes("allMids")) return ok("hl-allMids.json");
    }
    const series = /series_id=(\d+)/.exec(url);
    if (series) return SERIES[series[1]] ? ok(SERIES[series[1]]) : new Response("[]", { status: 200 });
    if (url.includes("slug=government-shutdown-by")) return ok("pm-shutdown.json");
    if (url.includes("/markets?sports_market_types=moneyline")) return ok("pm-nfl-games.json");
    return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
  };
  return {
    fetch: impl as typeof fetch,
    calls,
    fail(re, status) {
      failures.push([re, status]);
    },
  };
}
