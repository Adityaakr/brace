import { instrument } from "@/lib/stats/counters";
import { CATALOG, crowd, TOPIC_ORDER, type CrowdMarket, type CrowdSource, type CrowdTopic, type SourcePick } from "@/lib/crowd";
import { cacheHeaders, clientKey, error, json, preflight, r, rateLimiter } from "../_lib/http";

const limit = rateLimiter(120, 60_000);
const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);
const SOURCES: SourcePick[] = ["all", "best", "jupiter", "polymarket", "hyperliquid"];

function wire(m: CrowdMarket) {
  return {
    ...m,
    asOf: iso(m.asOf),
    closesAt: iso(m.closesAt),
    outcomes: m.outcomes.map((o) => ({ ...o, prob: r(o.prob, 4) })),
  };
}

/**
 * GET /api/v1/crowd
 *   (default)            the Odds board: every tracked question, by topic, every enabled source
 *   ?topic=fed           one section (fed, central-banks, inflation, jobs, growth,
 *                        crypto-targets, earnings, politics, sports)
 *   ?key=boe             one question (keys: GET /api/v1/crowd?catalog=1)
 *   ?kind=fomc&at=<ISO|ms>  the questions resolving on a calendar event
 *   ?source=polymarket   all | best | jupiter | polymarket | hyperliquid
 * Every market carries `source`, `asOf` (when Brace read the source) and
 * `stale` when a failing source is being served from cache.
 */
async function handleGET(request: Request) {
  if (!limit(clientKey(request.headers))) return error(429, "rate_limited", "Too many requests; retry in a minute.", { "retry-after": "60" });
  const q = new URL(request.url).searchParams;
  const source = (q.get("source") ?? undefined) as SourcePick | undefined;
  if (source && !SOURCES.includes(source)) return error(400, "invalid_source", `source must be one of ${SOURCES.join(", ")}.`);
  const svc = crowd();

  if (q.get("catalog") === "1") {
    return json(
      { sources: svc.sources(), catalog: CATALOG.map((e) => ({ key: e.key, topic: e.topic, title: e.title, calendarKind: e.calendarKind ?? null, sources: (["jupiter", "polymarket", "hyperliquid"] as const).filter((s) => e[s]) satisfies CrowdSource[] })) },
      { headers: cacheHeaders(3600, 86_400) },
    );
  }

  const key = q.get("key");
  if (key) {
    if (!CATALOG.some((e) => e.key === key)) return error(404, "unknown_key", `No tracked question "${key}". See ?catalog=1.`);
    const markets = await svc.forKey(key, { source: source ?? "all" });
    return json({ asOf: iso(Date.now()), key, markets: markets.map(wire) }, { headers: cacheHeaders(60, 300) });
  }

  const kind = q.get("kind");
  if (kind) {
    const raw = q.get("at") ?? "";
    const at = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
    if (!Number.isFinite(at)) return error(400, "invalid_time", "at must be the release time as ISO or epoch ms.");
    const markets = await svc.forEvent({ kind, releaseAt: at, symbol: q.get("symbol")?.toUpperCase() }, { source: source ?? "all" });
    return json({ asOf: iso(Date.now()), kind, at: iso(at), markets: markets.map(wire) }, { headers: cacheHeaders(60, 300) });
  }

  const topic = q.get("topic") as CrowdTopic | null;
  if (topic && !TOPIC_ORDER.includes(topic)) return error(400, "invalid_topic", `topic must be one of ${TOPIC_ORDER.join(", ")}.`);
  const board = await svc.board({ topic: topic ?? undefined, source: source ?? "all" });
  return json(
    { ...board, asOf: iso(board.asOf), sections: board.sections.map((s) => ({ ...s, markets: s.markets.map(wire) })) },
    { headers: cacheHeaders(60, 300) },
  );
}

export function OPTIONS() {
  return preflight();
}

export const GET = instrument("v1/crowd", handleGET);
