import { STATIC_ROWS } from "@/lib/calendar/calendar";
import { world } from "@/lib/world/client";
import { worldEventUrl } from "@/lib/world/config";
import { worldEventFor } from "@/lib/world/events";
import type { WorldEvent } from "@/lib/world/types";
import { fmtProb, fmtUsdCompact } from "../../_lib/format";
import { SourceBadge } from "../SourceBadge";
import { WorldHedge } from "./WorldHedge";
import w from "./cover.module.css";

/**
 * World's own market on a Brace event (the Fed: WXFEDTARGET-26DEC), read on
 * the server through Brace's World client so the key never reaches the
 * browser. Outcomes are Solana tokens, so this is the one crowd price a
 * trader can also hedge with, from the ticket's Hedge option.
 *
 * Without the key, or when World does not answer within 2.5 s, it says so
 * and links to the market on world.xyz instead of guessing a number.
 *
 * Its styles are the Hedge section's (cover.module.css), which the event
 * page loads anyway; the Predictions strip uses globals, so neither route
 * loads one more render-blocking CSS file (that cost ~150 ms of first paint
 * on a phone).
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

const STRIP: React.CSSProperties = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 14px", margin: "0 0 16px", padding: "10px 14px", fontSize: 13.5 };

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
      <div className="box-head">
        <h2 id="world-h">Trade it on World</h2>
        <a href={url} target="_blank" rel="noreferrer" className={`small link ${w.tickerLink}`}>
          <SourceBadge source="world" label="World" /> <span className={w.ticker}>{link.ticker}</span> ↗
        </a>
      </div>
      <div className="box-body">
        {read.ok ? <Brackets ev={read.event} /> : <Off reason={read.reason} url={url} />}
        {read.ok && world().configured ? <WorldHedge eventId={eventId} /> : null}
        <p className="tiny faint" style={{ margin: 0 }}>
          World is Brace&apos;s venue for event markets: outcomes are Solana tokens bought in your own wallet, settled by World through Chainlink. The trade
          ticket&apos;s Hedge option buys the same bracket;{" "}
          <a href={`/hedge?e=${encodeURIComponent(eventId)}`} className="link">
            see the payoff on your position
          </a>
          .
        </p>
      </div>
    </section>
  );
}

function Brackets({ ev }: { ev: WorldEvent }) {
  const shown = ev.markets.filter((m) => m.status === "active" || m.status === "");
  if (!shown.length) return <p className="small muted">World lists this market but nothing is trading on it right now.</p>;
  const lead = shown.reduce((a, b) => ((b.prob ?? -1) > (a.prob ?? -1) ? b : a));
  return (
    <div className="stack" style={{ "--gap": "10px" } as React.CSSProperties}>
      <div className={w.mktHead}>
        <p className={w.mktTitle}>{ev.title}</p>
        <p className={w.mktMeta}>
          {ev.openInterestUsd > 0 ? `${fmtUsdCompact(ev.openInterestUsd)} open interest · ` : ""}
          {ev.trades24h !== null ? `${ev.trades24h} trades in 24 h · ` : ""}live mid of World&apos;s book
        </p>
      </div>
      <ul className={w.mkt} aria-label={`${ev.title} on World`}>
        {shown.map((m) => (
          <li key={m.ticker} data-lead={m === lead ? "" : undefined} title={`bid ${cents(m.yesBid)} · ask ${cents(m.yesAsk)}`}>
            <span className={w.mktLabel}>
              <span>{m.label}</span> <span className={w.mktAsk}>buy {cents(m.yesAsk)}</span>
            </span>
            <span className={w.mktBar} aria-hidden="true">
              <span className="fill" style={{ width: `${Math.max(1.5, (m.prob ?? 0) * 100)}%` }} />
            </span>
            <span className={w.mktProb}>{pct(m.prob)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Off({ reason, url }: { reason: string; url: string }) {
  return (
    <div className="stack" style={{ "--gap": "10px", justifyItems: "start" } as React.CSSProperties}>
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
    <aside className="card" style={STRIP} aria-label="World's market on the Fed decision">
      <SourceBadge source="world" label="World" />
      <span className="small muted">{read.ok ? read.event.title : "Fed decision"}</span>
      {top.length ? (
        <span style={{ display: "flex", flexWrap: "wrap", gap: 6, minWidth: 0 }}>
          {top.map((m) => (
            <span key={m.ticker} className="chip">
              {m.label} <span className="num">{pct(m.prob)}</span>
            </span>
          ))}
        </span>
      ) : (
        <span className="small muted">{read.ok ? "Nothing trading right now." : read.reason}</span>
      )}
      <span style={{ flex: "1 1 auto" }} />
      <a href={`/e/${eventId}#world`} className="small link">
        Fed page →
      </a>
      <a href={url} target="_blank" rel="noreferrer" className="small link">
        world.xyz ↗
      </a>
    </aside>
  );
}
