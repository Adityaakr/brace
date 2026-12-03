/**
 * Refresh path for the market calendar: re-read the primary sources and
 * report where lib/calendar's hand-checked rows have drifted.
 *
 *   pnpm calendar:check                 # human report; exit 1 on drift
 *   pnpm calendar:check --json out.json # also write the machine report
 *   pnpm calendar:check --from 2027-01-01 --to 2027-01-31   # default: today + 35 days
 *
 * Sources (all keyless): BLS ICS (needs a UA with a contact URL), BEA release
 * dates JSON, TreasuryDirect upcoming auctions, Phoenix market metadata
 * (earnings, checked against lib/events/earnings-overrides.ts), DefiLlama
 * unlock datasets for Phoenix-listed tokens, Deribit option expiries.
 *
 * It never edits data files: it prints the rows to add or fix, with the
 * source line, for a human to paste into lib/calendar/data/.
 */
import { writeFileSync } from "node:fs";
import { STATIC_ROWS } from "@/lib/calendar/calendar";
import { EARNINGS_OVERRIDES } from "@/lib/events/earnings-overrides";

const UA = "brace/1.0 (+https://brace-beta.vercel.app)";
const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const from = arg("--from") ? Date.parse(arg("--from")!) : Date.now() - 86_400_000;
const to = arg("--to") ? Date.parse(arg("--to")!) : Date.now() + 35 * 86_400_000;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const etDay = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(ms);

interface Finding {
  check: string;
  status: "ok" | "missing" | "mismatch" | "note" | "error";
  detail: string;
}
const findings: Finding[] = [];
const push = (f: Finding) => findings.push(f);

async function get(url: string, init: RequestInit = {}): Promise<Response> {
  let last: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { ...init, headers: { "user-agent": UA, accept: "*/*", ...init.headers }, signal: AbortSignal.timeout(20_000) });
      if (r.ok) return r;
      last = new Error(`${r.status} ${url}`);
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 500 * 2 ** i));
  }
  throw last;
}

const rowsOn = (kind: string, d: string) => STATIC_ROWS.filter((r) => r.kind === kind && etDay(r.at) === d);

/** BLS: jobs, CPI, PPI, import prices, JOLTS. */
async function bls() {
  const map: Record<string, string> = { "Employment Situation": "jobs", "Consumer Price Index": "cpi", "Producer Price Index": "ppi", "U.S. Import and Export Price Indexes": "import-prices", "Job Openings and Labor Turnover Survey": "jolts" };
  const ics = await (await get("https://www.bls.gov/schedule/news_release/bls.ics")).text();
  for (const ev of ics.split("BEGIN:VEVENT").slice(1)) {
    const name = /SUMMARY:(.*)/.exec(ev)?.[1]?.trim() ?? "";
    const dt = /DTSTART[^:]*:(\d{4})(\d{2})(\d{2})/.exec(ev);
    const kind = map[name];
    if (!kind || !dt) continue;
    const d = `${dt[1]}-${dt[2]}-${dt[3]}`;
    const t = Date.parse(`${d}T12:00:00Z`);
    if (t < from || t > to) continue;
    push(rowsOn(kind, d).length ? { check: "BLS", status: "ok", detail: `${name} ${d}` } : { check: "BLS", status: "missing", detail: `${name} on ${d} (kind ${kind}) has no row` });
  }
}

/** BEA: GDP, personal income and outlays (PCE), trade. */
async function bea() {
  const map: Record<string, string> = { "Gross Domestic Product": "gdp", "Personal Income and Outlays": "pce", "U.S. International Trade in Goods and Services": "trade" };
  const j = (await (await get("https://apps.bea.gov/API/signup/release_dates.json")).json()) as Record<string, { release_dates?: string[] }>;
  for (const [name, kind] of Object.entries(map)) {
    for (const iso of j[name]?.release_dates ?? []) {
      const t = Date.parse(iso);
      if (t < from || t > to) continue;
      const d = etDay(t);
      const rows = rowsOn(kind, d);
      push(
        !rows.length
          ? { check: "BEA", status: "missing", detail: `${name} on ${d} has no row` }
          : rows[0].at !== t
            ? { check: "BEA", status: "mismatch", detail: `${name} ${d}: row at ${new Date(rows[0].at).toISOString()}, BEA ${iso}` }
            : { check: "BEA", status: "ok", detail: `${name} ${d}` },
      );
    }
  }
}

/** TreasuryDirect: note and bond auctions (bills are not listed in the calendar). */
async function treasury() {
  const list = (await (await get("https://www.treasurydirect.gov/TA_WS/securities/upcoming?format=json")).json()) as Record<string, string>[];
  for (const a of list) {
    if (a.securityType !== "Note" && a.securityType !== "Bond") continue;
    const d = (a.auctionDate || a.competitiveAuctionCloseDate || "").slice(0, 10);
    const t = Date.parse(`${d}T12:00:00Z`);
    if (!d || t < from || t > to) continue;
    push(rowsOn("auction", d).length ? { check: "Treasury", status: "ok", detail: `${a.securityTerm} ${a.securityType} ${d}` } : { check: "Treasury", status: "missing", detail: `${a.securityTerm} ${a.securityType}${a.reopening === "Yes" ? " (reopening)" : ""} auction on ${d} has no row` });
  }
}

/** Phoenix earnings metadata against the override table. */
async function phoenix() {
  const markets = (await (await get("https://perp-api.phoenix.trade/v1/view/exchange/markets")).json()) as { symbol: string; metadata?: { earningsDatesV2?: { date: string; time?: string }[] } }[];
  for (const m of markets) {
    for (const e of m.metadata?.earningsDatesV2 ?? []) {
      const t = Date.parse(`${e.date}T12:00:00Z`);
      const o = EARNINGS_OVERRIDES[m.symbol];
      if (o && Math.abs(t - Date.parse(`${o.date}T12:00:00Z`)) <= 21 * 86_400_000) {
        push(
          e.date === o.date
            ? { check: "Phoenix earnings", status: "note", detail: `${m.symbol}: Phoenix now says ${e.date}, same as the override; the override can go` }
            : { check: "Phoenix earnings", status: "note", detail: `${m.symbol}: Phoenix says ${e.date}, override keeps ${o.date} (${o.source.name})` },
        );
      } else if (t >= from && t <= to) push({ check: "Phoenix earnings", status: "ok", detail: `${m.symbol} ${e.date} ${e.time ?? ""}`.trim() });
    }
  }
}

/** DefiLlama unlock datasets for Phoenix-listed tokens. */
async function unlocks() {
  const slugs: Record<string, string> = { PUMP: "pump", ARB: "arbitrum-foundation", ZRO: "layerzero", MON: "monad", XPL: "plasma", LIT: "lighter", SUI: "sui-foundation", JUP: "jupiter", ENA: "ethena", HYPE: "hyperliquid", JTO: "jito", ONDO: "ondo-finance", WLD: "worldcoin" };
  for (const [sym, slug] of Object.entries(slugs)) {
    try {
      const j = (await (await get(`https://defillama-datasets.llama.fi/emissions/${slug}`)).json()) as { metadata?: { events?: { timestamp: number; noOfTokens: number[]; category?: string }[] } };
      // Staking emissions drip daily; they are not unlock events.
      const evs = (j.metadata?.events ?? []).filter((e) => e.category !== "staking" && e.timestamp * 1000 >= from && e.timestamp * 1000 <= to);
      const byDay = new Map<string, number>();
      for (const e of evs) byDay.set(day(e.timestamp * 1000), (byDay.get(day(e.timestamp * 1000)) ?? 0) + Math.max(...e.noOfTokens));
      for (const [d, n] of byDay) {
        if (n < 1_000_000) continue;
        const has = STATIC_ROWS.some((r) => (r.kind === "unlock" || r.kind === "lockup") && r.moves.symbols.includes(sym) && Math.abs(r.at - Date.parse(`${d}T12:00:00Z`)) <= 2 * 86_400_000);
        push(has ? { check: "Unlocks", status: "ok", detail: `${sym} ${d} ~${Math.round(n / 1e6)}M` } : { check: "Unlocks", status: "missing", detail: `${sym} unlock of ~${Math.round(n / 1e6)}M on ${d} has no row (defillama ${slug})` });
      }
    } catch (e) {
      push({ check: "Unlocks", status: "error", detail: `${sym}: ${e instanceof Error ? e.message : String(e)}` });
    }
  }
}

/** Deribit: the quarterly BTC expiry (largest open interest) in range. */
async function deribit() {
  const j = (await (await get("https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=option")).json()) as { result: { instrument_name: string; open_interest: number }[] };
  const oi = new Map<string, number>();
  for (const r of j.result) {
    const exp = r.instrument_name.split("-")[1];
    oi.set(exp, (oi.get(exp) ?? 0) + r.open_interest);
  }
  const [top, n] = [...oi.entries()].sort((a, b) => b[1] - a[1])[0];
  const row = STATIC_ROWS.find((r) => r.kind === "expiry");
  push({ check: "Deribit", status: "note", detail: `largest BTC expiry ${top}: ${Math.round(n).toLocaleString("en-US")} BTC OI; calendar row ${row?.id ?? "none"}` });
}

const checks = { bls, bea, treasury, phoenix, unlocks, deribit };
for (const [name, fn] of Object.entries(checks)) {
  try {
    await fn();
  } catch (e) {
    push({ check: name, status: "error", detail: e instanceof Error ? e.message : String(e) });
  }
}

const bad = findings.filter((f) => f.status === "missing" || f.status === "mismatch");
for (const f of findings) console.log(`${f.status.padEnd(8)} ${f.check.padEnd(16)} ${f.detail}`);
console.log(`\n${findings.length} checks, ${bad.length} drift, ${findings.filter((f) => f.status === "error").length} source errors (${day(from)} – ${day(to)})`);
const out = arg("--json");
if (out) writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), from: day(from), to: day(to), findings }, null, 2));
process.exitCode = bad.length ? 1 : 0;
