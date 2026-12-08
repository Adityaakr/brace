/**
 * Operate the calibration loop from a terminal.
 *
 *   pnpm receipts tick                     # what the cron does, now
 *   pnpm receipts snapshot <eventId>       # force a pre-event snapshot now
 *   pnpm receipts quote <eventId>          # quote the live book, store nothing
 *   pnpm receipts settle <eventId>         # build the receipt from stored snapshot
 *   pnpm receipts calibration              # recompute the tally
 *
 * Storage: Postgres when DATABASE_URL is set (BRACE_STORE picks one outright),
 * else Vercel Blob when BLOB_READ_WRITE_TOKEN is set, else ./.data/.
 * Every command prints runtime, outbound calls by host, bytes and peak RSS.
 */
import { productionDeps, receiptEvent, RECEIPT_EVENTS } from "@/lib/receipts/deps";
import { newIoStats } from "@/lib/receipts/io";
import type { EventSnapshot } from "@/lib/receipts/model";
import { recomputeCalibration, settleReceipt } from "@/lib/receipts/receipt";
import { quoteBook, takeSnapshot } from "@/lib/receipts/snapshot";
import { KEYS } from "@/lib/receipts/store";
import { tick } from "@/lib/receipts/tick";

const [cmd = "tick", arg] = process.argv.slice(2);
const deps = productionDeps();
const t0 = performance.now();
let peak = 0;
const sampler = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 20);

function event(id: string | undefined) {
  const e = id ? receiptEvent(id) : undefined;
  if (!e) throw new Error(`unknown event ${id}; one of: ${RECEIPT_EVENTS.map((x) => x.id).join(", ")}`);
  return e;
}

async function main() {
  console.error(`store: ${deps.store.kind}`);
  switch (cmd) {
    case "tick":
      return tick(Date.now(), deps);
    case "quote": {
      const io = newIoStats();
      const q = await quoteBook(event(arg), deps, io);
      return { board: q.board, coverage: q.coverage, market: q.market.map((m) => m.eventTicker), errors: q.errors, quoteMs: q.quoteMs, io };
    }
    case "snapshot": {
      const s = await takeSnapshot(event(arg), deps);
      return { board: { ...s.board, top: s.board.top.slice(0, 3), bySymbol: s.board.bySymbol.slice(0, 5) }, coverage: s.coverage, perf: s.perf, errors: s.errors };
    }
    case "settle": {
      const snap = await deps.store.getJSON<EventSnapshot>(KEYS.snapshot(event(arg).id));
      if (!snap) throw new Error("no snapshot stored for that event");
      const r = await settleReceipt(snap, deps);
      return { summary: { ...r.summary, stats: { ...r.summary.stats, buckets: undefined } }, perf: r.perf, errors: r.errors };
    }
    case "calibration":
      return recomputeCalibration(deps.store, Date.now());
    default:
      throw new Error(`unknown command ${cmd}`);
  }
}

main()
  .then((out) => {
    clearInterval(sampler);
    console.log(JSON.stringify(out, null, 2));
    console.error(`done in ${Math.round(performance.now() - t0)} ms, peak RSS ${Math.round(peak / 1e6)} MB`);
  })
  .catch((err) => {
    clearInterval(sampler);
    console.error(err);
    process.exit(1);
  });
