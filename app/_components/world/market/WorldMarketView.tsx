"use client";

import { useId, useState } from "react";
import { cents, multiple, roundSlug, type Outcome, type WorldMarketView } from "@/lib/world/market";
import { BraceBrief } from "../../ai/BraceBrief";
import { MarketChart } from "./MarketChart";
import { ActivityPanel, BookPanel, OutcomesPanel, RulesPanel } from "./MarketPanels";
import { MarketTicket } from "./MarketTicket";
import { useWorldMarket } from "./useWorldMarket";
import m from "./market.module.css";

/**
 * One World market, laid out like World's own market page: the asset and
 * title with a big countdown; the price to beat against the current price,
 * open interest and volume; the price line with the price to beat; past
 * rounds; then the order book, activity, outcomes and rules. On the right,
 * the ticket and the Brace AI summary. The same component fills the dialog
 * and the /world/<market> page.
 */

const ASSETS = ["SOL", "BTC", "ETH", "HYPE", "XRP"] as const;
const WINDOWS = [5, 15, 60] as const;

const fmtPx = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: v < 10 ? 4 : 2, maximumFractionDigits: v < 10 ? 4 : 2 })}`;
const compactUsd = (v: number) => (v >= 1000 ? `$${new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v)}` : `$${v.toFixed(2)}`);

function clock(ms: number): string {
  if (ms <= 0) return "0:00";
  const t = Math.ceil(ms / 1000);
  const d = Math.floor(t / 86_400);
  const h = Math.floor((t % 86_400) / 3600);
  const mi = Math.floor((t % 3600) / 60);
  const s = t % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}:${String(mi).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${mi}:${String(s).padStart(2, "0")}`;
}

export function WorldMarketPane({
  id,
  initial = null,
  restricted,
  onNavigate,
  headingLevel = 2,
  initialOutcome = "yes",
}: {
  /** A World market ticker or a rolling round slug ("sol-15m"). */
  id: string;
  /** The outcome the ticket opens on (Down when the trader clicked Down). */
  initialOutcome?: Outcome;
  initial?: WorldMarketView | null;
  restricted: string | null;
  /** Another market or round picked inside the view (asset, window, bracket). */
  onNavigate: (id: string) => void;
  headingLevel?: 1 | 2;
}) {
  const live = useWorldMarket(id, initial);
  const { st, view } = live;
  if (!view) {
    return (
      <div className={m.state} data-testid="world-market-view" data-state={st.state}>
        {st.state === "loading" ? (
          <>
            <div className={`${m.skelBlock} shimmer`} aria-hidden="true" />
            <p role="status">Reading World&apos;s market…</p>
          </>
        ) : (
          <>
            <p role={st.state === "error" ? "alert" : "status"}>{st.state === "off" || st.state === "error" ? st.message : null}</p>
            {st.state === "error" ? (
              <button type="button" className="btn btn-sm" onClick={live.retry}>
                Try again
              </button>
            ) : null}
          </>
        )}
      </div>
    );
  }
  return <Loaded key={view.ticker} live={live} view={view} restricted={restricted} onNavigate={onNavigate} headingLevel={headingLevel} id={id} initialOutcome={initialOutcome} />;
}

function Loaded({
  live,
  view,
  restricted,
  onNavigate,
  headingLevel,
  id,
  initialOutcome,
}: {
  initialOutcome: Outcome;
  live: ReturnType<typeof useWorldMarket>;
  view: WorldMarketView;
  restricted: string | null;
  onNavigate: (id: string) => void;
  headingLevel: 1 | 2;
  id: string;
}) {
  const [outcome, setOutcome] = useState<Outcome>(initialOutcome);
  const [tab, setTab] = useState<"book" | "activity" | "outcomes" | "rules">("book");
  const tabsId = useId();
  const { now, mark, link, closed } = live;
  const H = headingLevel === 1 ? "h1" : "h2";
  const round = view.kind === "round";
  const left = view.closeTime - now;
  const change = round && mark !== null && view.priceToBeat !== null ? mark - view.priceToBeat : null;
  const finalized = view.status === "finalized" || view.status === "determined" || (closed && !!view.result);

  const stats: { label: string; value: string; sub?: string; tone?: "up" | "down"; testid?: string }[] = round
    ? [
        { label: "Price to beat", value: view.priceToBeat !== null ? fmtPx(view.priceToBeat) : "—", sub: "Chainlink 60-s average at open", testid: "world-beat" },
        {
          label: "Current price",
          value: mark !== null ? fmtPx(mark) : "—",
          sub: change !== null ? `${change >= 0 ? "▲" : "▼"} ${fmtPx(Math.abs(change))} · Phoenix mark` : "Phoenix mark",
          tone: change === null ? undefined : change >= 0 ? "up" : "down",
          testid: "world-current",
        },
        { label: `${view.yesLabel} odds`, value: view.prob !== null ? `${Math.round(view.prob * 100)}%` : "—", sub: `pays ${multiple(view.yesAsk)}` },
        { label: "Open interest", value: compactUsd(view.openInterestUsd), sub: "World" },
        { label: "Volume", value: compactUsd(view.volumeUsd), sub: "World, this market" },
      ]
    : [
        { label: "Yes odds", value: view.prob !== null ? `${Math.round(view.prob * 100)}%` : "—", sub: `pays ${multiple(view.yesAsk)}` },
        { label: "Best ask", value: `Yes ${cents(view.yesAsk)} · No ${cents(view.noAsk)}` },
        { label: "Open interest", value: compactUsd(view.openInterestUsd), sub: "World" },
        { label: "Volume", value: compactUsd(view.volumeUsd), sub: "World, this market" },
      ];

  const tabs = [
    { id: "book", label: "Order book" },
    { id: "activity", label: `Activity${view.trades.length ? ` (${view.trades.length})` : ""}` },
    { id: "outcomes", label: "Outcomes" },
    { id: "rules", label: "Rules" },
  ] as const;

  const context = round && view.asset ? ({ kind: "market", symbol: view.asset } as const) : view.braceEventId ? ({ kind: "event", id: view.braceEventId } as const) : undefined;

  return (
    <article className={m.view} data-testid="world-market-view" data-state="ok" data-kind={view.kind} aria-labelledby={`${tabsId}-title`}>
      <header className={m.head}>
        <span className={m.icon} aria-hidden="true">
          {round ? view.asset : "Fed"}
        </span>
        <div className={m.titles}>
          <span className={m.kicker}>
            <span>World{round ? " · Up or Down" : " · Event market"}</span>
            {round && view.asset ? (
              <span className={m.windows} role="group" aria-label="Round length">
                {WINDOWS.map((w) => (
                  <button key={w} type="button" aria-pressed={view.windowMin === w} onClick={() => view.windowMin !== w && onNavigate(roundSlug(view.asset!, w))}>
                    {w === 60 ? "1h" : `${w}m`}
                  </button>
                ))}
              </span>
            ) : null}
          </span>
          <H id={`${tabsId}-title`} className={m.title}>
            {round ? view.title : `${view.title}: ${view.question}`}
          </H>
          {round && view.asset ? (
            <label className={`${m.kicker} ${m.assetPick}`}>
              <span>Asset</span>
              <select value={view.asset} onChange={(e) => onNavigate(roundSlug(e.target.value, view.windowMin ?? 15))} aria-label="Asset">
                {ASSETS.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
        <div className={m.clock} data-testid="world-countdown">
          <span className={m.clockLabel}>{finalized ? "Settled" : closed ? "Closed" : round ? "Ends in" : "Closes in"}</span>
          <span className={m.clockValue} data-soon={!closed && left < 60_000 ? "" : undefined}>
            {finalized ? (view.result === "yes" ? view.yesLabel : view.result === "no" ? view.noLabel : "—") : closed ? (live.rolling ? "Next…" : "—") : clock(left)}
          </span>
        </div>
      </header>

      <div className={m.stats} data-n={stats.length}>
        {stats.map((s) => (
          <div key={s.label} className={m.stat} data-testid={s.testid}>
            <span className={m.statLabel}>{s.label}</span>
            <span className={`${m.statValue} ${s.tone === "up" ? m.up : s.tone === "down" ? m.down : ""}`}>{s.value}</span>
            {s.sub ? <span className={m.statSub}>{s.sub}</span> : null}
          </div>
        ))}
      </div>

      <div className={m.main}>
        <section className={`${m.card} ${m.chartCard}`} aria-label={round ? "Price over the round" : "Odds over the week"}>
          <div className={m.chartTop}>
            <span>{round ? `${view.asset} price · Phoenix mark, settles on Chainlink's 60-s average` : `World ${view.yesLabel} probability, last 7 days`}</span>
            <span className={m.live} data-link={link}>
              {closed ? "Closed" : link === "live" ? "Live" : link === "off" ? "Prices paused" : "Connecting…"}
            </span>
          </div>
          {round ? (
            <MarketChart
              points={view.spot}
              mode="price"
              from={view.openTime}
              to={view.closeTime}
              reference={view.priceToBeat}
              referenceLabel="Price to beat"
              live={mark}
              emptyNote={view.missing.includes("spot") ? "Phoenix's price did not load; it streams in live." : "The price line fills in as the round runs."}
            />
          ) : (
            <MarketChart points={view.history} mode="prob" from={now - 7 * 86_400_000} to={now} live={view.prob} emptyNote="World has no probability history for this market yet." />
          )}
          {round ? (
            <div className={m.rounds} aria-label="Past rounds" data-testid="world-past">
              <span>Past</span>
              {view.past.length ? (
                [...view.past].reverse().map((p) => (
                  <span
                    key={p.ticker}
                    className={m.chip}
                    data-r={p.result ?? undefined}
                    title={`${new Date(p.openTime).toISOString().slice(11, 16)}–${new Date(p.closeTime).toISOString().slice(11, 16)} UTC · ${p.result === "up" ? "Up" : p.result === "down" ? "Down" : "Unsettled"}${p.open !== null && p.close !== null ? ` · ${fmtPx(p.open)} → ${fmtPx(p.close)}` : ""}`}
                  >
                    {p.result === "up" ? "▲" : p.result === "down" ? "▼" : "·"}
                  </span>
                ))
              ) : (
                <span className={m.faint}>{view.missing.includes("past") ? "did not load" : "none yet"}</span>
              )}
              <span className={m.chipNow}>Now</span>
            </div>
          ) : null}
        </section>

        <section className={`${m.card} ${m.tabsCard}`}>
          <div className={m.tabs} role="tablist" aria-label="Market details">
            {tabs.map((t) => (
              <button
                key={t.id}
                id={`${tabsId}-${t.id}`}
                type="button"
                role="tab"
                className={m.tab}
                aria-selected={tab === t.id}
                aria-controls={`${tabsId}-${t.id}-panel`}
                tabIndex={tab === t.id ? 0 : -1}
                onClick={() => setTab(t.id)}
                onKeyDown={(e) => {
                  const i = tabs.findIndex((x) => x.id === tab);
                  const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                  if (!by) return;
                  e.preventDefault();
                  const next = tabs[(i + by + tabs.length) % tabs.length];
                  setTab(next.id);
                  requestAnimationFrame(() => document.getElementById(`${tabsId}-${next.id}`)?.focus());
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className={m.panel} role="tabpanel" id={`${tabsId}-${tab}-panel`} aria-labelledby={`${tabsId}-${tab}`}>
            <div key={tab} className="swap">
              {tab === "book" ? (
                <BookPanel view={view} outcome={outcome} setOutcome={setOutcome} on={!closed} />
              ) : tab === "activity" ? (
                <ActivityPanel view={view} now={now} />
              ) : tab === "outcomes" ? (
                <OutcomesPanel view={view} outcome={outcome} setOutcome={setOutcome} onPick={(t) => t !== view.ticker && onNavigate(t)} />
              ) : (
                <RulesPanel view={view} restricted={restricted} />
              )}
            </div>
          </div>
        </section>
      </div>

      <div className={m.side}>
        <MarketTicket view={view} outcome={outcome} setOutcome={setOutcome} restricted={restricted} closed={closed} />
        <BraceBrief
          className={m.brief}
          subject={`world:${view.ticker}`}
          context={context}
          label={round ? `${view.asset} ${view.windowMin === 60 ? "1h" : `${view.windowMin}m`} round` : "Fed decision"}
          prompt={round ? `Should I hedge my ${view.asset} position with this World round?` : `How does “${view.question}” sit against my positions?`}
        />
        {id !== view.ticker && live.rolling ? <p className={m.fine}>This link always shows the open round; it rolls to the next one at the close.</p> : null}
      </div>
    </article>
  );
}
