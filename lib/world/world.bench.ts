/**
 * `pnpm bench`: World's live price relay and the Jupiter odds parse, the
 * naive design measured next to the shipped one. Numbers go to docs/PERF.md.
 *
 * The relay replays 60 s of World's real `world_prices` feed for the three
 * open SOL rounds (recorded 2026-12-08, lib/world/__fixtures__/ws-sol-60s.json).
 */
import { expect, it } from "vitest";
import jupFed from "@/lib/crowd/__fixtures__/jup-fed.json";
import jupFedSearch from "@/lib/crowd/__fixtures__/jup-fed-search.json";
import { parseHits, pickHit, toGammaEvent } from "@/lib/crowd/jupiter";
import { measure, report } from "@/lib/perf/bench";
import { worldConfig } from "./config";
import recorded from "./__fixtures__/ws-sol-60s.json";
import { PriceHub, type SocketLike } from "./stream";
import { parseTick, type PriceTick } from "./updown";

const KEY = { WORLD_API_KEY: "bench-key" };

/** The recorded feed as World's raw websocket frames. */
const frames: string[] = (recorded.rows as unknown[][]).map(([ticker, yes_bid, yes_ask, no_bid, no_ask, percentage, slot]) =>
  JSON.stringify({ channel: "world_prices", type: "ticker", market_ticker: ticker, yes_bid, yes_ask, no_bid, no_ask, percentage, timestamp: 1796687520, slot }),
);
const TICKERS = ["R0", "R1", "R2"];

class ReplaySocket implements SocketLike {
  readyState = 0;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  send() {}
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
}

const sse = (t: PriceTick) => `event: tick\ndata: ${JSON.stringify(t)}\n\n`;

/** Shipped: one hub, one upstream socket, only price changes forwarded. Returns SSE frames and bytes written. */
function shipped(viewers: number) {
  let so: ReplaySocket | null = null;
  let sockets = 0;
  const hub = new PriceHub({
    config: worldConfig(KEY),
    url: "wss://bench",
    socket: () => {
      sockets++;
      so = new ReplaySocket();
      return so;
    },
    setTimer: () => 0,
    clearTimer: () => {},
  });
  let sent = 0;
  let bytes = 0;
  const offs = Array.from({ length: viewers }, () =>
    hub.subscribe(TICKERS, (t) => {
      sent++;
      bytes += sse(t).length;
    }),
  );
  (so as ReplaySocket | null)?.open();
  for (const f of frames) (so as ReplaySocket | null)?.onmessage?.({ data: f });
  for (const off of offs) off();
  return { sent, bytes, sockets };
}

/** Naive: every browser holds its own upstream socket and every frame is forwarded. */
function naive(viewers: number) {
  let sent = 0;
  let bytes = 0;
  for (let v = 0; v < viewers; v++) {
    for (const f of frames) {
      const t = parseTick(JSON.parse(f));
      if (!t) continue;
      sent++;
      bytes += sse(t).length;
    }
  }
  return { sent, bytes, sockets: viewers };
}

it("world relay: frames, bytes and sockets per 60 s of the real feed", () => {
  const rows = ["| viewers | design | upstream sockets | SSE frames / 60 s | SSE KB / 60 s | KB per viewer-minute |", "|---|---|---|---|---|---|"];
  for (const viewers of [1, 50]) {
    for (const [name, r] of [
      ["naive: a socket per browser, every frame", naive(viewers)],
      ["shipped: one hub, changes only", shipped(viewers)],
    ] as const) {
      rows.push(`| ${viewers} | ${name} | ${r.sockets} | ${r.sent} | ${(r.bytes / 1024).toFixed(0)} | ${(r.bytes / 1024 / viewers).toFixed(1)} |`);
    }
  }
  console.log(`\nrecorded feed: ${frames.length} frames in 60 s for 3 rounds\n` + rows.join("\n"));
  const s = shipped(1);
  const n = naive(1);
  expect(s.sockets).toBe(1);
  expect(s.sent).toBeLessThan(n.sent * 0.4);
});

it("world relay and jupiter parse: CPU", () => {
  const results = [
    measure(`replay the 60 s feed through the hub, 1 viewer (${frames.length} frames)`, () => shipped(1), { calls: 200 }),
    measure("replay the 60 s feed through the hub, 50 viewers", () => shipped(50), { calls: 50 }),
    measure("parseTick, one World frame", () => parseTick(JSON.parse(frames[0]!)), { calls: 20000 }),
    measure("Jupiter search → current Fed question (parseHits + pickHit)", () => pickHit(parseHits(jupFedSearch), /^Fed Decision in /i, Date.UTC(2026, 11, 7, 23, 45)), { calls: 5000 }),
    measure("Jupiter Fed event → Gamma shape (toGammaEvent)", () => toGammaEvent(jupFed), { calls: 5000 }),
  ];
  console.log("\n" + report(results));
  expect(results[2]!.p50Ms).toBeLessThan(0.05);
});
