/**
 * Brace's internal stats for a date range, aggregated in Postgres: trading
 * volume, traffic, the funnel, product usage and retention. Every section is
 * one GROUP BY over an indexed time range, run concurrently; the answer is
 * memoised for a minute per range. Read by /api/admin/stats (and
 * /api/admin/volume), /stats/internal and `pnpm stats`.
 *
 * Volume is **filled notional**: Phoenix orders' fills read back from
 * Phoenix (lib/stats/reconcile.ts) plus World buys that confirmed on chain
 * (a World buy fills when it lands). **Submitted notional** is what the
 * orders asked for. Only rows confirmed on chain count.
 */
import { statsDb, type Sql } from "./db";

const DAY_MS = 86_400_000;
const MEMO_MS = 60_000;
export const MAX_RANGE_DAYS = 400;

export interface StatsRange {
  /** First UTC day, YYYY-MM-DD. */
  from: string;
  /** Last UTC day, inclusive. */
  to: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);

/** A range from untrusted query values: default the last 30 days; clamped to MAX_RANGE_DAYS. */
export function parseRange(q: { from?: string | null; until?: string | null; to?: string | null; since?: string | null; days?: string | null }, now = Date.now()): StatsRange {
  const toRaw = q.to ?? q.until ?? null;
  const fromRaw = q.from ?? q.since ?? null;
  const to = toRaw && DAY.test(toRaw) && Number.isFinite(Date.parse(toRaw)) ? toRaw : dayOf(now);
  const days = q.days && /^\d{1,3}$/.test(q.days) ? Math.max(1, Math.min(MAX_RANGE_DAYS, Number(q.days))) : 30;
  let from = fromRaw === "all" ? "2026-01-01" : fromRaw && DAY.test(fromRaw) && Number.isFinite(Date.parse(fromRaw)) ? fromRaw : dayOf(Date.parse(to) - (days - 1) * DAY_MS);
  if (from > to) from = to;
  const span = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
  if (span > MAX_RANGE_DAYS) from = dayOf(Date.parse(to) - (MAX_RANGE_DAYS - 1) * DAY_MS);
  return { from, to };
}

export interface VolumeTotals {
  /** Filled notional, USD: the volume. */
  filledUsd: number;
  /** What the orders asked for, USD. */
  submittedUsd: number;
  /** Orders and World buys confirmed on chain. */
  trades: number;
  /** Every confirmed transaction Brace built (orders, TP/SL, cancels, collateral moves, ...). */
  txs: number;
  uniqueTraders: number;
  /** Builder fees Brace earned on filled routed orders, USD. */
  builderFeesUsd: number;
  /** Confirmed Phoenix orders whose fills are not read yet. */
  fillsPending: number;
  /** Rows waiting for on-chain confirmation. */
  pending: number;
}

export interface StatsReport {
  v: 1;
  range: StatsRange & { days: number };
  asOf: string;
  database: boolean;
  trading: {
    totals: VolumeTotals;
    byDay: { day: string; filledUsd: number; submittedUsd: number; trades: number; traders: number }[];
    byMarket: { market: string; venue: string; filledUsd: number; submittedUsd: number; trades: number }[];
    byVenue: { venue: string; filledUsd: number; submittedUsd: number; trades: number; traders: number }[];
    byKind: { kind: string; orderType: string | null; count: number; notionalUsd: number }[];
    byPlay: { play: string; count: number; notionalUsd: number }[];
    flows: { depositsUsd: number; deposits: number; withdrawalsUsd: number; withdrawals: number };
    recent: {
      at: string;
      venue: string;
      kind: string;
      market: string | null;
      side: string | null;
      notionalUsd: number;
      filledUsd: number | null;
      status: string;
      source: string;
      builder: boolean;
      signature: string;
      wallet: string;
    }[];
  };
  traffic: {
    pageviews: number;
    visitors: number;
    sessions: number;
    byDay: { day: string; pageviews: number; visitors: number }[];
    topPages: { path: string; views: number; visitors: number }[];
    referrers: { ref: string; visitors: number }[];
    campaigns: { source: string; medium: string | null; campaign: string | null; visitors: number }[];
    devices: { device: string; visitors: number }[];
    countries: { country: string; visitors: number }[];
  };
  funnel: { step: string; visitors: number }[];
  product: {
    aiQuestions: number;
    alertsCreated: number;
    alertsFired: number;
    receiptViews: number;
    calibrationViews: number;
    embedViews: number;
    blinkCalls: number;
    publicApiCalls: number;
    apiByRoute: { route: string; calls: number; avgMs: number; errors: number }[];
    apiErrors: { route: string; status: string; count: number }[];
    clientErrors: { code: string; count: number }[];
  };
  retention: {
    dau: number;
    wau: number;
    mau: number;
    walletsSeen: number;
    newWallets: number;
    returningWallets: number;
    repeatTraders: number;
  };
}

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const money = (v: unknown) => Math.round(num(v) * 100) / 100;

/** Rows that are trades (count toward volume). */
const TRADE = `status = 'confirmed' AND kind IN ('order', 'world-buy')`;
/** Filled notional of one row: Phoenix fills, World's paid amount. */
const FILLED = `CASE WHEN venue = 'world' THEN notional_usd ELSE COALESCE(filled_notional_usd, 0) END`;
const MARKET_PAGES = `'^/(trade|markets|hedge|predictions|world|w/|portfolio|board)'`;

const memo = new Map<string, { at: number; p: Promise<StatsReport> }>();

/** The report for a range (null database: an empty report that says so). Memoised for a minute. */
export function statsReport(range: StatsRange, now = Date.now(), db?: Sql | null): Promise<StatsReport> {
  const key = `${range.from}|${range.to}`;
  const hit = db === undefined ? memo.get(key) : undefined;
  if (hit && now - hit.at < MEMO_MS) return hit.p;
  const p = build(range, now, db);
  if (db === undefined) {
    memo.set(key, { at: now, p });
    p.catch(() => memo.delete(key));
    if (memo.size > 32) memo.delete(memo.keys().next().value as string);
  }
  return p;
}

function empty(range: StatsRange, days: number, now: number, database: boolean): StatsReport {
  return {
    v: 1,
    range: { ...range, days },
    asOf: new Date(now).toISOString(),
    database,
    trading: {
      totals: { filledUsd: 0, submittedUsd: 0, trades: 0, txs: 0, uniqueTraders: 0, builderFeesUsd: 0, fillsPending: 0, pending: 0 },
      byDay: [],
      byMarket: [],
      byVenue: [],
      byKind: [],
      byPlay: [],
      flows: { depositsUsd: 0, deposits: 0, withdrawalsUsd: 0, withdrawals: 0 },
      recent: [],
    },
    traffic: { pageviews: 0, visitors: 0, sessions: 0, byDay: [], topPages: [], referrers: [], campaigns: [], devices: [], countries: [] },
    funnel: [],
    product: {
      aiQuestions: 0,
      alertsCreated: 0,
      alertsFired: 0,
      receiptViews: 0,
      calibrationViews: 0,
      embedViews: 0,
      blinkCalls: 0,
      publicApiCalls: 0,
      apiByRoute: [],
      apiErrors: [],
      clientErrors: [],
    },
    retention: { dau: 0, wau: 0, mau: 0, walletsSeen: 0, newWallets: 0, returningWallets: 0, repeatTraders: 0 },
  };
}

async function build(range: StatsRange, now: number, dbArg?: Sql | null): Promise<StatsReport> {
  const days = Math.round((Date.parse(range.to) - Date.parse(range.from)) / DAY_MS) + 1;
  const sql = dbArg === undefined ? await statsDb() : dbArg;
  const out = empty(range, days, now, !!sql);
  if (!sql) return out;
  const lo = new Date(`${range.from}T00:00:00Z`);
  const hi = new Date(Date.parse(`${range.to}T00:00:00Z`) + DAY_MS);
  const end = new Date(Math.min(now, hi.getTime()));
  const u = sql.unsafe.bind(sql);

  const [totals, byDay, byMarket, byVenue, byKind, byPlay, recent, traffic, trafficDay, pages, refs, campaigns, devices, countries, funnel, counters, clientErrors, active, wallets, views] =
    await Promise.all([
      sql`SELECT
          COALESCE(SUM(${u(FILLED)}) FILTER (WHERE ${u(TRADE)}), 0) AS filled,
          COALESCE(SUM(notional_usd) FILTER (WHERE ${u(TRADE)}), 0) AS submitted,
          COUNT(*) FILTER (WHERE ${u(TRADE)}) AS trades,
          COUNT(*) FILTER (WHERE status = 'confirmed') AS txs,
          COUNT(DISTINCT wallet) FILTER (WHERE ${u(TRADE)}) AS traders,
          COALESCE(SUM(${u(FILLED)} * builder_fee_bps / 10000.0) FILTER (WHERE ${u(TRADE)} AND builder IS NOT NULL), 0) AS builder_fees,
          COUNT(*) FILTER (WHERE status = 'confirmed' AND venue = 'phoenix' AND kind = 'order' AND filled_notional_usd IS NULL) AS fills_pending,
          COUNT(*) FILTER (WHERE status = 'pending') AS pending
        FROM brace_trades WHERE at >= ${lo} AND at < ${hi}`,
      sql`SELECT to_char(date_trunc('day', at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, SUM(${u(FILLED)}) AS filled, SUM(notional_usd) AS submitted,
          COUNT(*) AS trades, COUNT(DISTINCT wallet) AS traders
        FROM brace_trades WHERE at >= ${lo} AND at < ${hi} AND ${u(TRADE)} GROUP BY 1 ORDER BY 1`,
      sql`SELECT COALESCE(market, '?') AS market, venue, SUM(${u(FILLED)}) AS filled, SUM(notional_usd) AS submitted, COUNT(*) AS trades
        FROM brace_trades WHERE at >= ${lo} AND at < ${hi} AND ${u(TRADE)} GROUP BY 1, 2 ORDER BY 3 DESC, 4 DESC LIMIT 25`,
      sql`SELECT venue, SUM(${u(FILLED)}) AS filled, SUM(notional_usd) AS submitted, COUNT(*) AS trades, COUNT(DISTINCT wallet) AS traders
        FROM brace_trades WHERE at >= ${lo} AND at < ${hi} AND ${u(TRADE)} GROUP BY 1 ORDER BY 2 DESC`,
      sql`SELECT kind, order_type, COUNT(*) AS n, SUM(notional_usd) AS notional
        FROM brace_trades WHERE at >= ${lo} AND at < ${hi} AND status = 'confirmed' GROUP BY 1, 2 ORDER BY 3 DESC`,
      sql`SELECT play, COUNT(*) AS n, SUM(notional_usd) AS notional
        FROM brace_trades WHERE at >= ${lo} AND at < ${hi} AND status = 'confirmed' AND play IS NOT NULL GROUP BY 1 ORDER BY 2 DESC`,
      sql`SELECT at, venue, kind, market, side, notional_usd, ${u(FILLED)} AS filled, filled_notional_usd, status, source, builder, signature, wallet
        FROM brace_trades WHERE at >= ${lo} AND at < ${hi} ORDER BY at DESC LIMIT 25`,
      sql`SELECT COUNT(*) FILTER (WHERE name = 'pageview') AS pageviews, COUNT(DISTINCT visitor) AS visitors, COUNT(DISTINCT session) AS sessions
        FROM brace_events WHERE at >= ${lo} AND at < ${hi}`,
      sql`SELECT to_char(date_trunc('day', at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, COUNT(*) FILTER (WHERE name = 'pageview') AS pageviews, COUNT(DISTINCT visitor) AS visitors
        FROM brace_events WHERE at >= ${lo} AND at < ${hi} GROUP BY 1 ORDER BY 1`,
      sql`SELECT path, COUNT(*) AS views, COUNT(DISTINCT visitor) AS visitors
        FROM brace_events WHERE at >= ${lo} AND at < ${hi} AND name = 'pageview' AND path IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 20`,
      sql`SELECT ref, COUNT(DISTINCT visitor) AS visitors
        FROM brace_events WHERE at >= ${lo} AND at < ${hi} AND ref IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 15`,
      sql`SELECT utm_source, utm_medium, utm_campaign, COUNT(DISTINCT visitor) AS visitors
        FROM brace_events WHERE at >= ${lo} AND at < ${hi} AND utm_source IS NOT NULL GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 15`,
      sql`SELECT device, COUNT(DISTINCT visitor) AS visitors FROM brace_events WHERE at >= ${lo} AND at < ${hi} AND device IS NOT NULL GROUP BY 1 ORDER BY 2 DESC`,
      sql`SELECT country, COUNT(DISTINCT visitor) AS visitors FROM brace_events WHERE at >= ${lo} AND at < ${hi} AND country IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 20`,
      sql`WITH v AS (
          SELECT visitor,
            bool_or(name = 'pageview') AS visited,
            bool_or(name = 'pageview' AND path ~ ${u(MARKET_PAGES)}) AS market,
            bool_or(name IN ('wallet_connect', 'signin')) AS wallet,
            bool_or(name = 'ticket_open') AS ticket,
            bool_or(name = 'order_simulated') AS simulated,
            bool_or(name IN ('order_confirmed', 'world_buy')) AS confirmed,
            array_agg(DISTINCT props::json->>'sig') FILTER (WHERE name IN ('order_confirmed', 'world_buy') AND props IS NOT NULL) AS sigs
          FROM brace_events WHERE at >= ${lo} AND at < ${hi} AND visitor IS NOT NULL GROUP BY visitor)
        SELECT COUNT(*) FILTER (WHERE visited) AS visited, COUNT(*) FILTER (WHERE market) AS market, COUNT(*) FILTER (WHERE wallet) AS wallet,
          COUNT(*) FILTER (WHERE ticket) AS ticket, COUNT(*) FILTER (WHERE simulated) AS simulated, COUNT(*) FILTER (WHERE confirmed) AS confirmed,
          COUNT(*) FILTER (WHERE confirmed AND EXISTS (SELECT 1 FROM brace_trades t WHERE t.signature = ANY(v.sigs) AND t.status = 'confirmed'
            AND (t.venue = 'world' OR t.filled_notional_usd > 0))) AS filled
        FROM v`,
      sql`SELECT name, key, SUM(n) AS n, SUM(ms) AS ms FROM brace_counters WHERE day >= ${range.from}::date AND day <= ${range.to}::date GROUP BY 1, 2`,
      sql`SELECT COALESCE(props::json->>'code', '?') AS code, COUNT(*) AS n FROM brace_events WHERE at >= ${lo} AND at < ${hi} AND name = 'error' GROUP BY 1 ORDER BY 2 DESC LIMIT 15`,
      sql`SELECT COUNT(DISTINCT visitor) FILTER (WHERE at >= ${new Date(end.getTime() - DAY_MS)}) AS dau,
          COUNT(DISTINCT visitor) FILTER (WHERE at >= ${new Date(end.getTime() - 7 * DAY_MS)}) AS wau,
          COUNT(DISTINCT visitor) AS mau
        FROM brace_events WHERE at >= ${new Date(end.getTime() - 30 * DAY_MS)} AND at < ${end}`,
      sql`WITH seen AS (
          SELECT wallet, at FROM brace_events WHERE wallet IS NOT NULL AND at < ${hi}
          UNION ALL SELECT wallet, at FROM brace_trades WHERE status = 'confirmed' AND at < ${hi}),
        w AS (SELECT wallet, MIN(at) AS first, bool_or(at >= ${lo}) AS active FROM seen GROUP BY wallet)
        SELECT COUNT(*) FILTER (WHERE active) AS seen, COUNT(*) FILTER (WHERE active AND first >= ${lo}) AS fresh,
          COUNT(*) FILTER (WHERE active AND first < ${lo}) AS returning,
          (SELECT COUNT(*) FROM (SELECT wallet FROM brace_trades WHERE at >= ${lo} AND at < ${hi} AND ${u(TRADE)} GROUP BY wallet HAVING COUNT(*) > 1) r) AS repeat
        FROM w`,
      sql`SELECT COUNT(*) FILTER (WHERE path ~ '^/(receipts|r/)') AS receipts, COUNT(*) FILTER (WHERE path LIKE '/calibration%') AS calibration,
          COUNT(*) FILTER (WHERE path ~ '^/(embed|e/)') AS embeds
        FROM brace_events WHERE at >= ${lo} AND at < ${hi} AND name = 'pageview'`,
    ]);

  const t = totals[0] ?? {};
  out.trading.totals = {
    filledUsd: money(t.filled),
    submittedUsd: money(t.submitted),
    trades: num(t.trades),
    txs: num(t.txs),
    uniqueTraders: num(t.traders),
    builderFeesUsd: money(t.builder_fees),
    fillsPending: num(t.fills_pending),
    pending: num(t.pending),
  };
  out.trading.byDay = byDay.map((r) => ({ day: String(r.day), filledUsd: money(r.filled), submittedUsd: money(r.submitted), trades: num(r.trades), traders: num(r.traders) }));
  out.trading.byMarket = byMarket.map((r) => ({ market: String(r.market), venue: String(r.venue), filledUsd: money(r.filled), submittedUsd: money(r.submitted), trades: num(r.trades) }));
  out.trading.byVenue = byVenue.map((r) => ({ venue: String(r.venue), filledUsd: money(r.filled), submittedUsd: money(r.submitted), trades: num(r.trades), traders: num(r.traders) }));
  out.trading.byKind = byKind.map((r) => ({ kind: String(r.kind), orderType: (r.order_type as string | null) ?? null, count: num(r.n), notionalUsd: money(r.notional) }));
  out.trading.byPlay = byPlay.map((r) => ({ play: String(r.play), count: num(r.n), notionalUsd: money(r.notional) }));
  for (const k of out.trading.byKind) {
    if (k.kind === "deposit") {
      out.trading.flows.deposits += k.count;
      out.trading.flows.depositsUsd = money(out.trading.flows.depositsUsd + k.notionalUsd);
    } else if (k.kind === "withdraw") {
      out.trading.flows.withdrawals += k.count;
      out.trading.flows.withdrawalsUsd = money(out.trading.flows.withdrawalsUsd + k.notionalUsd);
    }
  }
  out.trading.recent = recent.map((r) => ({
    at: new Date(r.at as Date).toISOString(),
    venue: String(r.venue),
    kind: String(r.kind),
    market: (r.market as string | null) ?? null,
    side: (r.side as string | null) ?? null,
    notionalUsd: money(r.notional_usd),
    filledUsd: r.venue === "world" ? money(r.filled) : r.filled_notional_usd === null ? null : money(r.filled_notional_usd),
    status: String(r.status),
    source: String(r.source),
    builder: r.builder !== null,
    signature: String(r.signature),
    wallet: String(r.wallet),
  }));

  const tr = traffic[0] ?? {};
  out.traffic.pageviews = num(tr.pageviews);
  out.traffic.visitors = num(tr.visitors);
  out.traffic.sessions = num(tr.sessions);
  out.traffic.byDay = trafficDay.map((r) => ({ day: String(r.day), pageviews: num(r.pageviews), visitors: num(r.visitors) }));
  out.traffic.topPages = pages.map((r) => ({ path: String(r.path), views: num(r.views), visitors: num(r.visitors) }));
  out.traffic.referrers = refs.map((r) => ({ ref: String(r.ref), visitors: num(r.visitors) }));
  out.traffic.campaigns = campaigns.map((r) => ({ source: String(r.utm_source), medium: (r.utm_medium as string | null) ?? null, campaign: (r.utm_campaign as string | null) ?? null, visitors: num(r.visitors) }));
  out.traffic.devices = devices.map((r) => ({ device: String(r.device), visitors: num(r.visitors) }));
  out.traffic.countries = countries.map((r) => ({ country: String(r.country), visitors: num(r.visitors) }));

  const f = funnel[0] ?? {};
  out.funnel = [
    { step: "Visited Brace", visitors: num(f.visited) },
    { step: "Viewed a market or trade page", visitors: num(f.market) },
    { step: "Connected a wallet or signed in", visitors: num(f.wallet) },
    { step: "Opened a ticket", visitors: num(f.ticket) },
    { step: "Order simulated", visitors: num(f.simulated) },
    { step: "Signed and confirmed", visitors: num(f.confirmed) },
    { step: "Filled", visitors: num(f.filled) },
  ];

  const p = out.product;
  const apiRoutes = new Map<string, { calls: number; ms: number; errors: number }>();
  for (const c of counters) {
    const name = String(c.name);
    const key = String(c.key);
    const n = num(c.n);
    if (name === "api") {
      const cur = apiRoutes.get(key) ?? { calls: 0, ms: 0, errors: 0 };
      cur.calls += n;
      cur.ms += num(c.ms);
      apiRoutes.set(key, cur);
    } else if (name === "api_error") {
      const i = key.lastIndexOf(" ");
      const route = key.slice(0, i);
      const cur = apiRoutes.get(route) ?? { calls: 0, ms: 0, errors: 0 };
      cur.errors += n;
      apiRoutes.set(route, cur);
      p.apiErrors.push({ route, status: key.slice(i + 1), count: n });
    } else if (name === "alerts" && key === "fired") p.alertsFired += n;
  }
  const ok = (route: string) => {
    const r = apiRoutes.get(route);
    return r ? Math.max(0, r.calls - r.errors) : 0;
  };
  p.aiQuestions = ok("ai/chat");
  p.alertsCreated = ok("alerts/rules") + ok("alerts/subscribe");
  for (const [route, r] of apiRoutes) {
    if (route.startsWith("v1/")) p.publicApiCalls += r.calls;
    if (route.startsWith("actions/")) p.blinkCalls += r.calls;
  }
  p.apiByRoute = [...apiRoutes.entries()]
    .map(([route, r]) => ({ route, calls: r.calls, avgMs: r.calls ? Math.round(r.ms / r.calls) : 0, errors: r.errors }))
    .sort((a, b) => b.calls - a.calls)
    .slice(0, 30);
  p.apiErrors.sort((a, b) => b.count - a.count).splice(20);
  const vw = views[0] ?? {};
  p.receiptViews = num(vw.receipts);
  p.calibrationViews = num(vw.calibration);
  p.embedViews = num(vw.embeds);
  p.clientErrors = clientErrors.map((r) => ({ code: String(r.code), count: num(r.n) }));

  const a = active[0] ?? {};
  const w = wallets[0] ?? {};
  out.retention = {
    dau: num(a.dau),
    wau: num(a.wau),
    mau: num(a.mau),
    walletsSeen: num(w.seen),
    newWallets: num(w.fresh),
    returningWallets: num(w.returning),
    repeatTraders: num(w.repeat),
  };
  return out;
}

/** Test hook. */
export function resetStatsMemo(): void {
  memo.clear();
}
