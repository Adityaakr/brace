import { STATIC_ROWS } from "@/lib/calendar/calendar";
import { world } from "@/lib/world/client";
import { worldEventUrl } from "@/lib/world/config";
import { worldEventFor } from "@/lib/world/events";
import type { WorldEvent } from "@/lib/world/types";
import { fmtProb, fmtUsdCompact } from "../../_lib/format";
import { SourceBadge } from "../SourceBadge";
import w from "./world.module.css";

/**
 * World's own market on a Brace event (the Fed: WXFEDTARGET-26DEC), read on
 * the server through Brace's World client so the key never reaches the
 * browser. Outcomes are Solana tokens, so this is the one crowd price a
 * trader can also hedge with, from the ticket's Hedge option.
 *
 * Without the key, or when World does not answer within 2.5 s, it says so
 * and links to the market on world.xyz instead of guessing a number.
 */

const WAIT_MS = 2_500;

type Read = { ok: true; event: WorldEvent } | { ok: false; reason: string };

async function readEvent(ticker: string): Promise<Read> {
  const c = world();
  if (!c.configured) return { ok: false, reason: c.config.reason ?? "World quotes unavailable." };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const event = await Promise.race([
      c.event(ticker),
      new Promise<never>((_, rej) => {
        timer = setTimeout(() => rej(new Error("slow")), WAIT_MS);
      }),
    ]);
    return { ok: true, event };
  } catch (err) {
    return { ok: false, reason: err instanceof Error && err.message !== "slow" ? `World odds unavailable: ${err.message}` : "World odds unavailable: World is not answering right now." };
  } finally {
    clearTimeout(timer);
  }
}

/** The next Fed decision World lists a market for, from the static calendar. */
export function nextWorldEventId(now: number): string | null {
  const row = STATIC_ROWS.find((r) => r.kind === "fomc" && r.at > now - 60 * 60_000 && worldEventFor(r.id));
  return row?.id ?? null;
}

const pct = (x: number | null) => (x === null ? "—" : fmtProb(x));
const cents = (x: number | null) => (x === null ? "—" : `${Math.round(x * 1000) / 10}¢`);

/** Full card for the event page. Renders nothing when World lists no market for the event. */
export async function WorldOdds({ eventId }: { eventId: string }) {
  const link = worldEventFor(eventId);
  if (!link) return null;
  const read = await readEvent(link.ticker);
  const url = worldEventUrl(link.ticker);
  return (
    <section className="box" id="world" aria-labelledby="world-h">
      <div className={`box-head ${w.head}`}>
        <h2 id="world-h">On World, settled on Solana</h2>
        <a href={url} target="_blank" rel="noreferrer" className="small link">
          <SourceBadge source="world" label="World" /> {link.ticker} ↗
        </a>
      </div>
      <div className="box-body">
        {read.ok ? <Brackets ev={read.event} /> : <Off reason={read.reason} url={url} />}
        <p className="tiny faint" style={{ margin: 0 }}>
          World&apos;s outcomes are Solana tokens: a long through this decision can buy the hawkish bracket as a hedge from its ticket&apos;s Hedge option. It pays on
          the decision, not on the price move.
        </p>
      </div>
    </section>
  );
}

function Brackets({ ev }: { ev: WorldEvent }) {
  const shown = ev.markets.filter((m) => m.status === "active" || m.status === "");
  if (!shown.length) return <p className="small muted">World lists this market but nothing is trading on it right now.</p>;
  return (
    <>
      <p className={w.question}>{ev.title}</p>
      <ul className={w.outs}>
        {shown.map((m) => (
          <li key={m.ticker}>
            <span className={w.label}>
              {m.label}
              <span className={w.quote}>
                bid {cents(m.yesBid)} · ask {cents(m.yesAsk)}
              </span>
            </span>
            <span className={w.bar} aria-hidden="true">
              <span style={{ width: `${Math.max(2, (m.prob ?? 0) * 100)}%` }} />
            </span>
            <span className="num">{pct(m.prob)}</span>
          </li>
        ))}
      </ul>
      <p className="tiny faint">
        {ev.openInterestUsd > 0 ? `${fmtUsdCompact(ev.openInterestUsd)} open interest · ` : ""}
        {ev.trades24h !== null ? `${ev.trades24h} trades in 24 h · ` : ""}mid of World&apos;s top of book, live from World&apos;s API
      </p>
    </>
  );
}

function Off({ reason, url }: { reason: string; url: string }) {
  return (
    <div className={w.off}>
      <p className="small muted">{reason}</p>
      <a href={url} target="_blank" rel="noreferrer" className="btn btn-sm">
        See the market on World ↗
      </a>
    </div>
  );
}

/** One line for Predictions: World's market on the next Fed decision, top brackets as chips. */
export async function WorldOddsStrip({ now }: { now: number }) {
  const eventId = nextWorldEventId(now);
  const link = eventId ? worldEventFor(eventId) : null;
  if (!eventId || !link) return null;
  const read = await readEvent(link.ticker);
  const url = worldEventUrl(link.ticker);
  const top = read.ok ? [...read.event.markets].filter((m) => m.prob !== null).sort((a, b) => (b.prob ?? 0) - (a.prob ?? 0)).slice(0, 3) : [];
  return (
    <aside className={w.strip} aria-label="World's market on the Fed decision">
      <SourceBadge source="world" label="World" />
      <span className={w.stripTitle}>{read.ok ? read.event.title : "Fed decision"}</span>
      {top.length ? (
        <span className={w.chips}>
          {top.map((m) => (
            <span key={m.ticker} className="chip">
              {m.label} <span className="num">{pct(m.prob)}</span>
            </span>
          ))}
        </span>
      ) : (
        <span className="small muted">{read.ok ? "Nothing trading right now." : read.reason}</span>
      )}
      <span className={w.grow} />
      <a href={`/e/${eventId}#world`} className="small link">
        Fed page →
      </a>
      <a href={url} target="_blank" rel="noreferrer" className="small link">
        world.xyz ↗
      </a>
    </aside>
  );
}
