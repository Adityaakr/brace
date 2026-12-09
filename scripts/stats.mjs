#!/usr/bin/env node
/**
 * Brace's internal stats from the command line.
 *
 *   pnpm stats                      # last 30 days: volume, traffic, funnel, usage, retention
 *   pnpm volume                     # trading volume only
 *   pnpm stats --days 7             # or --since 2026-12-01 --until 2026-12-10, or --all
 *   pnpm stats --json               # the raw JSON (/api/admin/stats or /api/admin/volume)
 *
 * Token: BRACE_ADMIN_TOKEN, BRACE_SCHEDULER_SECRET or CRON_SECRET in the
 * environment, or --token-file <path> holding one of them (a KEY=value line
 * or the bare token). Host: BRACE_STATS_URL (default https://bracemarkets.com).
 * Node 20+, no dependencies.
 */
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

if (flag("help") || flag("h")) {
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("*/")[0].replace(/^#!.*\n\/\*\*\n?/, "").replace(/^ \* ?/gm, ""));
  process.exit(0);
}

function tokenFrom(text) {
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?(?:BRACE_ADMIN_TOKEN|BRACE_SCHEDULER_SECRET|CRON_SECRET)\s*=\s*"?([^"\s]+)"?/.exec(line);
    if (m) return m[1];
  }
  const bare = text.trim();
  return bare && !bare.includes("=") && !bare.includes("\n") ? bare : null;
}

const file = opt("token-file");
const token = (file ? tokenFrom(readFileSync(file, "utf8")) : null) ?? process.env.BRACE_ADMIN_TOKEN ?? process.env.BRACE_SCHEDULER_SECRET ?? process.env.CRON_SECRET;
const base = (opt("url") ?? process.env.BRACE_STATS_URL ?? "https://bracemarkets.com").replace(/\/+$/, "");
const volumeOnly = flag("volume") || process.env.npm_lifecycle_event === "volume";

const q = new URLSearchParams();
if (flag("all")) q.set("from", "all");
if (opt("days")) q.set("days", opt("days"));
if (opt("since") ?? opt("from")) q.set("from", opt("since") ?? opt("from"));
if (opt("until") ?? opt("to")) q.set("to", opt("until") ?? opt("to"));

const url = `${base}/api/admin/${volumeOnly ? "volume" : "stats"}${q.size ? `?${q}` : ""}`;
let res;
for (let attempt = 0; ; attempt++) {
  try {
    res = await fetch(url, { headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    if (res.status < 500 || attempt >= 2) break;
  } catch (err) {
    if (attempt >= 2) {
      console.error(`Could not reach ${base}: ${err instanceof Error ? err.message : err}`);
      process.exit(2);
    }
  }
  await new Promise((r) => setTimeout(r, 1_000 * 2 ** attempt));
}
const body = await res.json().catch(() => ({}));
if (!res.ok) {
  console.error(`${res.status} from ${url}: ${body.error ?? "no body"}${res.status === 401 ? "\nSet BRACE_ADMIN_TOKEN (or BRACE_SCHEDULER_SECRET / CRON_SECRET), or pass --token-file." : ""}`);
  process.exit(1);
}
if (flag("json")) {
  console.log(JSON.stringify(body, null, 2));
  process.exit(0);
}

const usd = (n) => `$${Number(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const int = (n) => Number(n ?? 0).toLocaleString("en-US");
const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);
const table = (rows, widths) => rows.map((r) => r.map((c, i) => (i === 0 ? pad(c, widths[i]) : lpad(c, widths[i]))).join("  ")).join("\n");

const totals = volumeOnly ? body.totals : body.trading.totals;
const tr = volumeOnly ? body : body.trading;
console.log(`Brace ${volumeOnly ? "volume" : "stats"} · ${body.range.from} to ${body.range.to} UTC (${body.range.days} days) · ${base}${body.database ? "" : " · NO DATABASE"}`);
console.log("");
console.log(
  table(
    [
      ["Volume (filled notional)", usd(totals.filledUsd)],
      ["Submitted notional", usd(totals.submittedUsd)],
      ["Trades (orders + World buys)", int(totals.trades)],
      ["Unique traders", int(totals.uniqueTraders)],
      ["All confirmed Brace txs", int(totals.txs)],
      ["Builder fees earned", usd(totals.builderFeesUsd)],
      ["Fills still being read", int(totals.fillsPending)],
      ["Awaiting confirmation", int(totals.pending)],
      ["Deposits", `${usd(tr.flows.depositsUsd)} (${int(tr.flows.deposits)})`],
      ["Withdrawals", `${usd(tr.flows.withdrawalsUsd)} (${int(tr.flows.withdrawals)})`],
    ],
    [30, 22],
  ),
);
if (tr.byVenue.length) {
  console.log("\nBy venue");
  console.log(table([["venue", "filled", "submitted", "trades", "traders"], ...tr.byVenue.map((v) => [v.venue, usd(v.filledUsd), usd(v.submittedUsd), int(v.trades), int(v.traders)])], [10, 16, 16, 8, 8]));
}
if (tr.byMarket.length) {
  console.log("\nBy market");
  console.log(table([["market", "venue", "filled", "submitted", "trades"], ...tr.byMarket.slice(0, 15).map((m) => [m.market, m.venue, usd(m.filledUsd), usd(m.submittedUsd), int(m.trades)])], [28, 8, 16, 16, 8]));
}
if (tr.byKind.length) {
  console.log("\nBy kind (every confirmed tx)");
  console.log(table([["kind", "type", "count", "notional"], ...tr.byKind.map((k) => [k.kind, k.orderType ?? "-", int(k.count), usd(k.notionalUsd)])], [12, 10, 8, 16]));
}
if (tr.byDay.length) {
  console.log("\nBy day");
  console.log(table([["day", "filled", "submitted", "trades", "traders"], ...tr.byDay.map((d) => [d.day, usd(d.filledUsd), usd(d.submittedUsd), int(d.trades), int(d.traders)])], [12, 16, 16, 8, 8]));
}
if (!volumeOnly) {
  const t = body.traffic;
  console.log(`\nTraffic: ${int(t.visitors)} visitors, ${int(t.pageviews)} page views, ${int(t.sessions)} sessions`);
  if (t.topPages.length) console.log(table(t.topPages.slice(0, 8).map((p) => [p.path, int(p.views)]), [40, 8]));
  if (t.referrers.length) console.log(`Referrers: ${t.referrers.slice(0, 6).map((r) => `${r.ref} ${r.visitors}`).join(", ")}`);
  console.log("\nFunnel (visitors)");
  const top = body.funnel[0]?.visitors || 0;
  console.log(table(body.funnel.map((f, i) => [f.step, int(f.visitors), i === 0 || !top ? "" : `${((f.visitors / top) * 100).toFixed(1)}%`]), [34, 8, 7]));
  const p = body.product;
  console.log(
    `\nUsage: ${int(p.aiQuestions)} Brace AI questions, ${int(p.alertsCreated)} alerts created, ${int(p.alertsFired)} fired, ${int(p.publicApiCalls)} public API calls, ${int(p.blinkCalls)} Blink calls, ${int(p.receiptViews)} receipt views`,
  );
  const rt = body.retention;
  console.log(`Retention: DAU ${int(rt.dau)}, WAU ${int(rt.wau)}, MAU ${int(rt.mau)}; wallets seen ${int(rt.walletsSeen)} (${int(rt.newWallets)} new, ${int(rt.returningWallets)} returning); ${int(rt.repeatTraders)} traded 2+ times`);
}
