import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { connection } from "next/server";
import { BadRequest } from "@/lib/markets/validate";
import { world, WorldError } from "@/lib/world/client";
import { parseTicker, worldErrorResponse } from "@/lib/world/route";
import { MAX_STREAM_TICKERS, priceHub } from "@/lib/world/stream";
import type { PriceTick } from "@/lib/world/updown";

export const maxDuration = 300;

/** A stream ends after this and the browser's EventSource reconnects (well inside maxDuration). */
const LIFETIME_MS = 240_000;
const HEARTBEAT_MS = 15_000;

/**
 * GET /api/world/stream?tickers=A,B,C: World's live bid/ask for those markets
 * as server-sent events (`event: tick`, data = PriceTick JSON). The server
 * holds World's websocket and key (lib/world/stream.ts); the browser only
 * ever talks to Brace. Display only: a buy always re-quotes on World's
 * Order API first, as World's docs require.
 */
const MARKET_TICKER = /^WX[A-Z0-9]+-[A-Z0-9]+-[A-Z0-9]+$/;

async function handleGET(req: NextRequest) {
  await connection();
  let tickers: string[];
  try {
    const raw = (req.nextUrl.searchParams.get("tickers") ?? "").split(",").filter(Boolean);
    if (!raw.length) throw new BadRequest("tickers is required");
    if (raw.length > MAX_STREAM_TICKERS) throw new BadRequest(`at most ${MAX_STREAM_TICKERS} tickers`);
    // Market tickers only (World's are WX…-<event>-<market>), so junk cannot take the hub's subscription slots.
    tickers = [...new Set(raw.map(parseTicker))];
    if (tickers.some((t) => !MARKET_TICKER.test(t))) throw new BadRequest("tickers must be World market tickers like WXSOL15M-26DEC081200-15");
    const w = world();
    if (!w.configured) throw new WorldError("unavailable", w.config.reason ?? "World is not configured on this deployment.", 503);
  } catch (err) {
    return worldErrorResponse(err, "world-stream");
  }

  const enc = new TextEncoder();
  let stop = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const write = (s: string) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(s));
        } catch {
          end();
        }
      };
      const onTick = (t: PriceTick) => write(`event: tick\ndata: ${JSON.stringify(t)}\n\n`);
      let unsub: () => void = () => {};
      const beat = setInterval(() => write(`: ping\n\n`), HEARTBEAT_MS);
      const life = setTimeout(() => end(), LIFETIME_MS);
      function end() {
        if (closed) return;
        closed = true;
        clearInterval(beat);
        clearTimeout(life);
        unsub();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
      stop = end;
      // ready first: subscribing replays each ticker's last tick at once, and those follow it.
      write(`retry: 2000\n\nevent: ready\ndata: ${JSON.stringify({ tickers })}\n\n`);
      try {
        unsub = priceHub().subscribe(tickers, onTick);
      } catch {
        write(`event: down\ndata: {}\n\n`);
        end();
        return;
      }
      req.signal.addEventListener("abort", end, { once: true });
    },
    cancel() {
      stop();
    },
  });
  return new Response(body, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
}

export const GET = instrument("world/stream", handleGET);
