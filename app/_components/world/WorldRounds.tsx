"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { applyTick, settlementLine, WINDOW_LABEL, type PriceTick, type RoundWindow, type UpDownBoard, type UpDownRound } from "@/lib/world/updown";
import { fmtProb } from "../../_lib/format";
import { SourceBadge } from "../SourceBadge";
import { useWorldCoverPanel, WorldCoverAction, WorldCoverDetails } from "./WorldCover";
import type { WorldCoverArgs } from "./useWorldCover";
import s from "./rounds.module.css";

/**
 * World, the venue: the asset's live Up/Down rounds (5 min, 15 min, 1 hour)
 * with World's odds, the price to beat and the time left, and a buy that
 * signs in the trader's own wallet and lands through World's Lander.
 *
 * Prices stream from Brace's relay of World's websocket (/api/world/stream,
 * server-sent events; the key stays on the server). When a round closes the
 * card reads the next one from /api/world/rounds. A buy always re-quotes on
 * World's Order API first (the ticket below), as World's docs require.
 *
 * `restricted` is decided on the server from the request's country (World's
 * restricted list, lib/markets/geo.ts): prices still show, but no buy and no
 * link to World.
 */

type Link = "connecting" | "live" | "off";

const PAYOUTS = [10, 25, 50, 100] as const;

export function WorldRounds({ asset, initial, restricted, compact = false }: { asset: string; initial: UpDownBoard | null; restricted: string | null; compact?: boolean }) {
  const [board, setBoard] = useState<UpDownBoard | null>(initial);
  const [now, setNow] = useState(() => initial?.asOf ?? Date.now());
  const [link, setLink] = useState<Link>("connecting");
  const [pick, setPick] = useState<{ ticker: string; up: boolean } | null>(null);
  const [payout, setPayout] = useState<number>(25);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const rolling = useRef(false);

  // One clock for every countdown on the card.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);

  // No board from the server (World slow at render): read it here.
  // A round that has closed: read the next one (World lists it as the last closes).
  const closed = !board || board.rounds.some((r) => r.closeTime <= now);
  useEffect(() => {
    if (!closed || rolling.current) return;
    rolling.current = true;
    const ac = new AbortController();
    const retry = setTimeout(() => (rolling.current = false), 3_000);
    fetch(`/api/world/rounds?asset=${encodeURIComponent(asset)}`, { signal: ac.signal, cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as UpDownBoard & { error?: string };
        if (!r.ok || !Array.isArray(j.rounds)) throw new Error(j.error ?? "World is not answering right now.");
        setBoard(j);
        setLoadErr(null);
      })
      .catch((e: unknown) => {
        if (!ac.signal.aborted) setLoadErr(e instanceof Error ? e.message : String(e));
      });
    return () => {
      ac.abort();
      clearTimeout(retry);
      rolling.current = false;
    };
  }, [closed, asset]);

  const tickers = useMemo(() => (board?.rounds ?? []).map((r) => r.ticker).join(","), [board]);

  // Live prices over SSE while the tab is visible; EventSource reconnects by itself.
  useEffect(() => {
    if (!tickers || typeof EventSource === "undefined") return;
    let es: EventSource | null = null;
    const open = () => {
      if (es || document.visibilityState === "hidden") return;
      setLink("connecting");
      es = new EventSource(`/api/world/stream?tickers=${encodeURIComponent(tickers)}`);
      es.addEventListener("ready", () => setLink("live"));
      es.addEventListener("tick", (ev) => {
        let t: PriceTick;
        try {
          t = JSON.parse((ev as MessageEvent<string>).data) as PriceTick;
        } catch {
          return;
        }
        setLink("live");
        setBoard((b) => (b ? { ...b, rounds: b.rounds.map((r) => (r.ticker === t.ticker ? applyTick(r, t) : r)) } : b));
      });
      es.addEventListener("down", () => {
        setLink("off");
        es?.close();
        es = null;
      });
      es.onerror = () => setLink("connecting");
    };
    const shut = () => {
      es?.close();
      es = null;
    };
    const vis = () => (document.visibilityState === "hidden" ? shut() : open());
    open();
    document.addEventListener("visibilitychange", vis);
    return () => {
      document.removeEventListener("visibilitychange", vis);
      shut();
    };
  }, [tickers]);

  const rounds = board?.rounds ?? [];
  const chosen = pick ? rounds.find((r) => r.ticker === pick.ticker) ?? null : null;
  // The round being bought closed: drop the ticket rather than quote a dead market.
  if (pick && board && !chosen) setPick(null);

  return (
    <section className={s.wrap} data-compact={compact ? "" : undefined} aria-labelledby={`world-rounds-${asset}`} data-testid="world-rounds">
      <header className={s.head}>
        <h2 id={`world-rounds-${asset}`} className={s.title}>
          <SourceBadge source="world" label="World" logoOnly /> <span>Trade on World</span>
          <span className={s.sub}>{asset} Up or Down</span>
        </h2>
        <span className={s.status} data-link={link} aria-live="polite">
          <span className={s.dot} aria-hidden="true" />
          {link === "live" ? "Live" : link === "off" ? "Prices paused" : "Connecting…"}
        </span>
        {!restricted ? (
          <a className={`${s.out} small link`} href="https://world.xyz/markets/crypto" target="_blank" rel="noreferrer">
            world.xyz ↗
          </a>
        ) : null}
      </header>

      {!rounds.length ? (
        <p className="small muted" role="status">
          {loadErr ?? "Reading World's open rounds…"}
        </p>
      ) : (
        <ul className={s.grid}>
          {rounds.map((r) => (
            <Round key={r.ticker} r={r} now={now} restricted={!!restricted} pick={pick} onPick={(up) => setPick({ ticker: r.ticker, up })} />
          ))}
        </ul>
      )}

      {restricted ? (
        <p className={`${s.note} small`} role="note">
          {restricted}
        </p>
      ) : chosen && pick ? (
        <Ticket key={`${chosen.ticker}:${pick.up}`} r={chosen} up={pick.up} payout={payout} setPayout={setPayout} onClose={() => setPick(null)} />
      ) : null}

      <p className={`${s.foot} tiny faint`}>
        {settlementLine(asset)}. Up wins if the close is at or above the open.
        {compact ? null : (
          <>
            {" "}
            World is where this trades: you sign in your own wallet and World&apos;s Lander lands it on Solana. Brace&apos;s other odds (Jupiter, Polymarket, Hyperliquid)
            are data only.
          </>
        )}
      </p>
    </section>
  );
}

function left(ms: number): string {
  if (ms <= 0) return "closing";
  const t = Math.ceil(ms / 1000);
  const m = Math.floor(t / 60);
  const sec = t % 60;
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m left` : `${m}:${String(sec).padStart(2, "0")} left`;
}

/** The level the close must beat, to the precision a 5-minute move needs (XRP and HYPE to 4 places). */
const beat = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: v < 10 ? 4 : 2, maximumFractionDigits: v < 10 ? 4 : 2 });

const cents = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}¢`);

function Round({ r, now, restricted, pick, onPick }: { r: UpDownRound; now: number; restricted: boolean; pick: { ticker: string; up: boolean } | null; onPick: (up: boolean) => void }) {
  const up = r.up;
  const span = Math.max(1, r.closeTime - r.openTime);
  const elapsed = Math.min(1, Math.max(0, (now - r.openTime) / span));
  const label = WINDOW_LABEL[r.windowMin as RoundWindow] ?? `${r.windowMin} min`;
  const selected = pick?.ticker === r.ticker ? pick.up : null;
  return (
    <li className={s.round} data-testid="world-round" data-window={r.windowMin}>
      <div className={s.rowTop}>
        <span className={s.win}>{label}</span>
        <span className={`${s.left} num`}>{left(r.closeTime - now)}</span>
      </div>
      <div className={s.track} aria-hidden="true">
        <span style={{ width: `${elapsed * 100}%` }} />
      </div>
      <p className={`${s.beat} small`}>
        Price to beat <strong className="num">{r.priceToBeat !== null ? `$${beat(r.priceToBeat)}` : "—"}</strong>
      </p>
      <div className={s.odds}>
        <button
          type="button"
          className={s.up}
          aria-pressed={selected === true}
          disabled={restricted || r.yesAsk === null}
          onClick={() => onPick(true)}
          title={`Buy Up at ${cents(r.yesAsk)} · bid ${cents(r.yesBid)}`}
        >
          <span>Up</span>
          <span className="num">{up !== null ? fmtProb(up) : "—"}</span>
          <span className={`${s.px} num`}>{cents(r.yesAsk)}</span>
        </button>
        <button
          type="button"
          className={s.down}
          aria-pressed={selected === false}
          disabled={restricted || r.noAsk === null}
          onClick={() => onPick(false)}
          title={`Buy Down at ${cents(r.noAsk)} · bid ${cents(r.noBid)}`}
        >
          <span>Down</span>
          <span className="num">{up !== null ? fmtProb(1 - up) : "—"}</span>
          <span className={`${s.px} num`}>{cents(r.noAsk)}</span>
        </button>
      </div>
    </li>
  );
}

function Ticket({ r, up, payout, setPayout, onClose }: { r: UpDownRound; up: boolean; payout: number; setPayout: (n: number) => void; onClose: () => void }) {
  const args: WorldCoverArgs = useMemo(
    () => ({ kind: "updown", eventId: `world-${r.asset.toLowerCase()}-${r.windowMin}`, side: up ? "long" : "short", symbol: r.asset, market: r.ticker, payoutUsd: payout, slippageBps: 100 }),
    [r.asset, r.windowMin, r.ticker, up, payout],
  );
  const p = useWorldCoverPanel(args);
  return (
    <div className={s.ticket} data-testid="world-ticket">
      <div className={s.ticketHead}>
        <strong className="small">
          Buy {up ? "Up" : "Down"} · {r.asset} {WINDOW_LABEL[r.windowMin as RoundWindow] ?? `${r.windowMin} min`}
        </strong>
        <div className="seg" role="group" aria-label="Payout if it wins">
          {PAYOUTS.map((v) => (
            <button key={v} type="button" aria-pressed={payout === v} onClick={() => setPayout(v)}>
              Win ${v}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close the World ticket">
          ✕
        </button>
      </div>
      <WorldCoverDetails p={p} />
      <div className="row wrap">
        <WorldCoverAction p={p} demo={false} authority={null} label={`Buy ${up ? "Up" : "Down"}`} />
      </div>
    </div>
  );
}
