"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { jumpMixture } from "@/config/models";
import { distanceForOdds } from "@/lib/odds";
import { floorTicket, hedgeTicket, shieldAmountFor, shieldTicket, stressMove, timeoutTicket } from "@/lib/trade/plays";
import { SAMPLE_LEVERAGES, SAMPLE_MARGINS } from "@/lib/trade/sample";
import { contextOf } from "@/lib/trade/seed";
import type { Side } from "@/lib/types";
import type { Ticket, Trigger } from "@/lib/trade/types";
import { useWallet } from "@/lib/wallet/store";
import { worldCoverQuote } from "@/lib/world/browser";
import { UPDOWN_ASSETS, updownAsset, worldEventFor } from "@/lib/world/events";
import { band, fmtDayEt, fmtEt, fmtLev, fmtPct, fmtPrice, fmtProb, fmtUsd } from "../../_lib/format";
import { SignInButton } from "../../_components/auth/SignInButton";
import { Countdown } from "../../_components/Countdown";
import { ModeledBadge } from "../../_components/Odds";
import { useSavedBook } from "../../_components/shell/SideNav";
import { CoverAction, CoverDetails, useCoverBuy } from "../../_components/trade/CoverPanel";
import { keptFraction } from "../../_components/trade/neutralize";
import { toCoverQuote, useCover } from "../../_components/trade/useCover";
import { WalletMenu } from "../../_components/trade/WalletMenu";
import { useWorldCoverPanel, WorldCoverAction, WorldCoverDetails } from "../../_components/world/WorldCover";
import type { WorldCoverArgs } from "../../_components/world/useWorldCover";
import { rankActions, type ActionInput, type RankedAction } from "../actions";
import type { StudioData } from "../data";
import { breakEvenMove, eventRisk, replay as replayPlay } from "../history";
import type { IntelResult } from "../intel";
import { METHODS, methodInfo, type Method } from "../methods";
import { curves, legAfter, payoff, scenarioRows, windowSigma, type PerpLeg } from "../payoff";
import { EfficiencyPanel } from "./Efficiency";
import { EventRiskPanel } from "./EventRisk";
import { PayoffChart, pnl } from "./PayoffChart";
import { ReplayPanel } from "./ReplayPanel";
import { RiskIntel } from "./RiskIntel";
import { TicketDialog } from "./TicketDialog";
import h from "../hedge.module.css";

const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

/**
 * The calculator: one position (the trader's own, or a labelled sample on a
 * live market) through one release, with the tab's methods priced by the
 * Neutralize ticket's own plays (lib/trade/plays.ts). It shows the four steps
 * (position, release risk, action, outcome), the payoff across price moves,
 * the exact legs and fees, what happens after the window, and the action:
 * World's buy in place for Hedge and Floor, the full Neutralize ticket (its
 * simulation, signing, arming and restore) for Timeout, Go flat and Shield.
 *
 * Position, market and release changes go through the URL (the server
 * reprices the seed); method and target change in place.
 */
export function Studio({ data, intel }: { data: StudioData; intel: Promise<IntelResult> }) {
  const { seed, tab, sample } = data;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const p = seed.position;
  const ctx = useMemo(() => contextOf(seed), [seed]);
  const release = seed.event.releaseAt;
  const windowEnd = release + (seed.model.windowMinutes - seed.model.releaseOffsetMinutes) * MIN;
  const curLev = p.collateral > 0 ? p.notional / p.collateral : 0;
  const base = tab === "hedge" ? "/hedge" : "/hedge/neutralize";

  const [method, setMethod] = useState<Method>(data.method);
  const defaultTarget = Math.max(1, Math.min(5, Math.floor(curLev / 2) || 1));
  // Half steps, as the slider here and in the ticket.
  const [target, setTarget] = useState(() => (data.target !== null && data.target >= 1 && data.target < curLev ? Math.floor(data.target * 2) / 2 : defaultTarget));
  const free = seed.crossFreeCollateral;
  const suggestedShield = useMemo(() => {
    const d = distanceForOdds(
      0.02,
      p.side,
      { annualVol: seed.model.annualVol, jump: jumpMixture(seed.model.jumpSd) },
      { minutes: seed.model.windowMinutes, releaseAt: seed.model.releaseOffsetMinutes },
    );
    return Math.round(shieldAmountFor(ctx, d, free));
  }, [ctx, free, p.side, seed.model]);
  const [shieldAmt, setShieldAmt] = useState(suggestedShield);

  // The ticket's defaults: act 5 minutes before the print (now, inside that), restore at the window's end.
  const cut: Trigger = useMemo(() => (data.now > release - 5 * MIN ? { kind: "now" } : { kind: "clock", at: release - 5 * MIN }), [data.now, release]);
  const restore: Trigger = useMemo(() => ({ kind: "clock", at: windowEnd }), [windowEnd]);
  const lev = method === "flat" ? 0 : target;
  const timeoutT = useMemo(() => timeoutTicket(ctx, { targetLeverage: lev, cut, restore, slippageBps: seed.defaultSlippageBps }), [ctx, lev, cut, restore, seed.defaultSlippageBps]);
  const shieldT = useMemo(() => shieldTicket(ctx, { amount: shieldAmt, shield: cut, unshield: restore }), [ctx, shieldAmt, cut, restore]);

  // Cover quotes exactly as the ticket takes them: World for the Fed (Hedge) and the
  // release hour of SOL, BTC, ETH, XRP and HYPE (Floor), else the venue-agnostic quote.
  const atRisk = timeoutT.worstCaseWithout;
  const worldArgs: WorldCoverArgs | null = useMemo(() => {
    const covered = method === "hedge" ? !!worldEventFor(seed.event.id) : method === "floor" ? !!updownAsset(p.symbol) : false;
    if (!covered) return null;
    return { kind: method as "hedge" | "floor", eventId: seed.event.id, side: p.side, symbol: p.symbol, payoutUsd: Math.max(1, Math.round(atRisk)), slippageBps: 100 };
  }, [method, seed.event.id, p.symbol, p.side, atRisk]);
  const world = useWorldCoverPanel(worldArgs);
  const cover = useCover((method === "hedge" || method === "floor") && !worldArgs ? method : null, seed, timeoutT.before.liquidationPrice, windowEnd);
  const coverBuy = useCoverBuy(cover);
  const quote = useMemo(() => {
    if (worldArgs) return world.q ? worldCoverQuote(world.q) : null;
    return cover.ticket ? toCoverQuote(cover.ticket, cover.gate) : null;
  }, [worldArgs, world.q, cover.ticket, cover.gate]);

  const info = methodInfo(method);
  const ticket: Ticket = useMemo(() => {
    switch (method) {
      case "timeout":
      case "flat":
        return timeoutT;
      case "shield":
        return shieldT;
      case "hedge":
        return hedgeTicket(ctx, quote);
      case "floor":
        return floorTicket(ctx, quote);
    }
  }, [method, timeoutT, shieldT, ctx, quote]);

  const kept = keptFraction(ticket, curLev, lev);
  const po = payoff({ ticket, side: p.side, notional: p.notional, collateral: p.collateral, kept, quote });
  const rows = scenarioRows(po, p.side, seed.model);
  const before: PerpLeg = { side: p.side, notional: p.notional, collateral: p.collateral, distance: ticket.before.distance };
  const after = legAfter(ticket, p.side, p.notional, p.collateral, kept);
  const chart = curves(po, seed.model, { before, after });
  const sd = windowSigma(seed.model);
  const stress = stressMove(seed.model);

  // Measured history (the backtest's past windows of this release) and the play replayed through it.
  const history = data.history;
  const risk = useMemo(() => (history ? eventRisk(history, p.side, ticket.before.distance, sd) : null), [history, p.side, ticket.before.distance, sd]);
  const replayed = useMemo(
    () => (history ? replayPlay(history, { play: ticket.play, before, after, cost: ticket.cost.total, quote, priced: po.priced }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- before/after are rebuilt each render from these inputs
    [history, ticket, quote, po.priced, kept, p.notional, p.collateral],
  );
  const breakEven = breakEvenMove(po, p.side, Math.max(4 * sd, ticket.before.distance * 1.2));

  // Every play this page can price on this position now, ranked by 3σ loss avoided per dollar.
  const suggestedCut = defaultTarget;
  const actions: RankedAction[] = useMemo(() => {
    const items: ActionInput[] = [];
    if (curLev > suggestedCut + 0.25) {
      const t = timeoutTicket(ctx, { targetLeverage: suggestedCut, cut, restore, slippageBps: seed.defaultSlippageBps });
      items.push({ method: "timeout", ticket: t, size: `Cut ${fmtLev(curLev)} → ${fmtLev(suggestedCut)}`, priced: t.executable });
    }
    const flat = timeoutTicket(ctx, { targetLeverage: 0, cut, restore, slippageBps: seed.defaultSlippageBps });
    items.push({ method: "flat", ticket: flat, size: "Close all, reopen after", priced: flat.executable });
    if (free > 0 && suggestedShield > 0) {
      const sh = shieldTicket(ctx, { amount: suggestedShield, shield: cut, unshield: restore });
      items.push({ method: "shield", ticket: sh, size: `Move ${fmtUsd(suggestedShield)} in`, priced: sh.executable });
    }
    for (const m of ["hedge", "floor"] as const) {
      const available = m === "hedge" ? !!worldEventFor(seed.event.id) : !!updownAsset(p.symbol);
      if (!available) continue;
      const live = method === m && quote ? quote : null;
      const t = m === "hedge" ? hedgeTicket(ctx, live) : floorTicket(ctx, live);
      items.push({
        method: m,
        ticket: live ? t : { ...t, blockedReason: method === m ? "Waiting for World's live quote." : "Open it to get World's live quote." },
        size: live ? `Buy ${live.contracts.toLocaleString("en-US")} contracts` : "Quote on open",
        priced: !!live,
      });
    }
    return rankActions(items);
  }, [ctx, curLev, suggestedCut, cut, restore, seed.defaultSlippageBps, seed.event.id, free, suggestedShield, method, quote, p.symbol]);

  // Method and target live in the URL too (shareable), without a server round trip.
  const hrefWith = (patch: Record<string, string | null>, path = base) => {
    const q = new URLSearchParams();
    if (sample) {
      q.set("sym", sample.symbol);
      q.set("side", sample.side);
      q.set("lev", String(sample.leverage));
      q.set("margin", String(sample.margin));
    } else q.set("pos", seed.key);
    if (data.mine?.from === "link") q.set("a", data.mine.address);
    q.set("e", seed.event.id);
    q.set("m", method);
    if (method === "timeout") q.set("t", String(target));
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) q.delete(k);
      else q.set(k, v);
    }
    return `${path}?${q}`;
  };
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    q.set("m", method);
    if (method === "timeout") q.set("t", String(target));
    else q.delete("t");
    window.history.replaceState(window.history.state, "", `${base}?${q}${window.location.hash}`);
  }, [method, target, base]);
  const go = (patch: Record<string, string | null>) => startTransition(() => router.replace(hrefWith(patch), { scroll: false }));

  // A wallet connected or signed in here saves the book (a cookie): reprice for it,
  // unless the page was opened on a named book (`?a=`).
  const saved = useSavedBook();
  const serverBook = data.mine?.from === "link" ? null : (data.mine?.address ?? null);
  const linked = data.mine?.from === "link";
  useEffect(() => {
    if (!linked && saved !== null && saved !== serverBook) startTransition(() => router.refresh());
  }, [saved, serverBook, linked, router]);

  const methods = METHODS.filter((m) => m.tab === tab);
  const priced = po.priced;
  const outcome = quote?.outcome ?? null;

  // A ranked action opens its play: in place on this tab, or on the other tab for the same position and release.
  const pick = useCallback(
    (a: RankedAction) => {
      const info = methodInfo(a.method);
      if (info.tab === tab) {
        setMethod(a.method);
        if (a.method === "timeout") setTarget(suggestedCut);
        document.getElementById("calculator")?.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      router.push(hrefWith({ m: a.method, t: a.method === "timeout" ? String(suggestedCut) : null }, info.tab === "hedge" ? "/hedge" : "/hedge/neutralize") + "#calculator");
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hrefWith reads the same inputs
    [tab, suggestedCut, router, sample, seed.key, seed.event.id, method, target],
  );

  return (
    <>
    <section id="calculator" className={h.studio} aria-labelledby="calc-h" data-pending={pending ? "" : undefined} aria-busy={pending} data-mode={sample ? "sample" : "own"}>
      <header className={h.studioHead}>
        <div>
          <span className="eyebrow">{sample ? "Calculator · sample position" : "Calculator · your position, live"}</span>
          <h2 id="calc-h" className="h2">
            {tab === "hedge" ? "Hedge" : "Neutralize"} {p.symbol} {p.side} through {seed.event.title}
          </h2>
        </div>
        <ModeledBadge title="Liq odds and worst cases are Brace's model; World quotes are live prices." />
      </header>

      <PositionBar data={data} go={go} hrefWith={hrefWith} />

      <nav className={h.events} aria-label="Release to price through">
        {data.events.map((e) => (
          <button key={e.id} type="button" className={h.evt} aria-current={e.id === seed.event.id ? "page" : undefined} onClick={() => go({ e: e.id })}>
            <span>{e.short}</span>
            <span className={h.evtDay}>{fmtDayEt(iso(e.releaseAt))}</span>
          </button>
        ))}
      </nav>

      <div className={h.methods} role="tablist" aria-label={`${tab === "hedge" ? "Hedge" : "Neutralize"} method`}>
        {methods.map((m) => (
          <button key={m.id} type="button" role="tab" aria-selected={method === m.id} aria-controls="hz-plan" className={h.method} onClick={() => setMethod(m.id)}>
            <span className={h.mName}>{m.name}</span>
            <span className={h.mWhat}>{m.what}</span>
            <span className={h.mVenue}>{m.venue}</span>
          </button>
        ))}
      </div>

      <ol className={h.steps} aria-label="Step by step">
        <li className={h.step}>
          <span className={h.stepN}>1</span>
          <span className={h.stepLabel}>Your position</span>
          <strong className={h.stepBig}>
            {p.symbol} <span className="side" data-side={p.side}>{p.side}</span> <span className="num">{fmtLev(curLev)}</span>
          </strong>
          <span className={h.stepMeta}>
            <span className="num">{fmtUsd(p.notional)}</span> notional · <span className="num">{fmtUsd(p.collateral)}</span> margin · {p.marginMode}
          </span>
          <span className={h.stepMeta}>
            Liq <span className="num">{fmtPrice(ticket.before.liquidationPrice)}</span> · <span className="num">{fmtPct(Math.min(ticket.before.distance, 9.99), 1)}</span> away
          </span>
        </li>
        <li className={h.step}>
          <span className={h.stepN}>2</span>
          <span className={h.stepLabel}>The release risk</span>
          <strong className={h.stepBig}>{seed.event.title}</strong>
          <span className={h.stepMeta}>
            {fmtDayEt(iso(release))} · {fmtEt(iso(release))} · <Countdown to={iso(release)} serverNow={data.now} className="num" />
          </span>
          <span className={h.stepMeta}>
            Liq odds through it{" "}
            <b className="num" data-band-text={band(ticket.before.withEvent)}>
              {fmtProb(ticket.before.withEvent)}
            </b>{" "}
            · 3σ move <span className="num">±{fmtPct(stress, 1)}</span>
          </span>
        </li>
        <li className={h.step}>
          <span className={h.stepN}>3</span>
          <span className={h.stepLabel}>{info.name}</span>
          <strong className={h.stepBig}>{actionLine(method, ticket, lev, quote)}</strong>
          <span className={h.stepMeta}>{priced ? <>About <span className="num">{fmtUsd(ticket.cost.total, { cents: true })}</span> all in</> : (ticket.blockedReason ?? "Not priced yet.")}</span>
        </li>
        <li className={h.step}>
          <span className={h.stepN}>4</span>
          <span className={h.stepLabel}>The outcome</span>
          <strong className={h.stepBig}>
            {method === "hedge" || method === "floor" ? (
              quote ? (
                <>
                  Pays <span className="num">{fmtUsd(quote.payout)}</span> if it goes against you
                </>
              ) : (
                "No live quote, so no cover"
              )
            ) : priced ? (
              <>
                Liq odds <span className="num">{fmtProb(ticket.before.withEvent)}</span> →{" "}
                <span className="num" data-band-text={band(ticket.after.withEvent)}>
                  {fmtProb(ticket.after.withEvent)}
                </span>
              </>
            ) : (
              "Nothing changes"
            )}
          </strong>
          <span className={h.stepMeta}>
            Worst case (3σ) <span className="num">{fmtUsd(ticket.worstCaseWithout, { cents: true })}</span> →{" "}
            <span className="num">{fmtUsd(priced ? ticket.worstCase : ticket.worstCaseWithout, { cents: true })}</span>
          </span>
        </li>
      </ol>

      <div className={h.main}>
        <div className={h.colChart}>
          <div className={h.panel}>
            <div className={h.panelHead}>
              <h3 className={h.h3}>Profit and loss through the window</h3>
              <span className="tiny faint">at the move&apos;s worst point; a touch of the liq price liquidates</span>
            </div>
            <PayoffChart
              curves={chart.curves}
              span={chart.span}
              sd={sd}
              mark={p.markPrice}
              side={p.side}
              markers={[
                { move: p.side === "long" ? -ticket.before.distance : ticket.before.distance, label: "Liq now", tone: "before" as const },
                ...(priced && Math.abs(after.distance - ticket.before.distance) > 1e-6 && after.notional > 0
                  ? [{ move: p.side === "long" ? -after.distance : after.distance, label: `Liq with ${info.name}`, tone: "after" as const }]
                  : []),
              ]}
              labels={{
                hold: "Held as it is",
                with: method === "hedge" ? `${info.name}, if the bracket misses` : `With ${info.name}`,
                hit: `${info.name}, if ${outcome ? "the bracket lands" : "it pays"}`,
              }}
              summary={chartSummary(rows, info.name, method === "hedge")}
            />
          </div>
          <ScenarioTable rows={rows} mark={p.markPrice} name={info.name} hedge={method === "hedge" && priced} priced={priced} />
          <EventRiskPanel
            history={history}
            risk={risk}
            symbol={p.symbol}
            side={p.side}
            distance={ticket.before.distance}
            sd={sd}
            odds={{ withEvent: ticket.before.withEvent, quiet: ticket.before.quiet }}
            releaseAt={release}
            now={data.now}
            eventTitle={seed.event.title}
          />
        </div>

        <div id="hz-plan" className={h.colPlan} role="tabpanel">
          <div className={h.panel}>
            <div className={h.panelHead}>
              <h3 className={h.h3}>{ticket.headline}</h3>
            </div>
            <p className={h.lead}>{info.what}</p>

            {method === "timeout" ? (
              <label className={h.field}>
                <span className={h.fieldHead}>
                  <span className="small muted">Leverage through the print</span>
                  <span className="num">
                    <span className="faint">{fmtLev(curLev)} →</span> <strong>{fmtLev(target)}</strong>
                  </span>
                </span>
                <input type="range" min={1} max={Math.max(1, Math.floor(curLev))} step={0.5} value={target} onChange={(e) => setTarget(Number(e.target.value))} aria-valuetext={`${target}x`} disabled={curLev <= 1} />
                <span className={h.presets}>
                  {[2, 3, 5, 10]
                    .filter((x) => x < curLev)
                    .map((x) => (
                      <button key={x} type="button" className={h.preset} aria-pressed={target === x} onClick={() => setTarget(x)}>
                        {x}x
                      </button>
                    ))}
                </span>
              </label>
            ) : null}

            {method === "shield" ? (
              <label className={h.field}>
                <span className={h.fieldHead}>
                  <span className="small muted">Margin to move in</span>
                  <strong className="num">{fmtUsd(Math.min(shieldAmt, free), { cents: true })}</strong>
                </span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, Math.floor(free))}
                  step={Math.max(1, Math.round(free / 200))}
                  value={Math.min(shieldAmt, free)}
                  onChange={(e) => setShieldAmt(Number(e.target.value))}
                  disabled={free <= 0}
                />
                <span className="tiny faint">
                  {fmtUsd(free, { cents: true })} free in cross{sample ? " (the sample holds as much again in cross)" : ""}.
                  {suggestedShield > 0 ? ` ${fmtUsd(suggestedShield)} brings the odds near 2%.` : ""}
                </span>
              </label>
            ) : null}

            {method === "hedge" || method === "floor" ? (
              <div className={h.quote}>{worldArgs ? <WorldCoverDetails p={world} /> : <CoverDetails cover={cover} buy={coverBuy} />}</div>
            ) : null}

            <div className={h.block}>
              <span className={h.label}>Exact actions</span>
              {ticket.legs.length ? (
                <ol className={h.legs}>
                  {ticket.legs.map((l) => (
                    <li key={l.id}>
                      <span>{l.label}</span>
                      <span className="num faint">{l.trigger.kind === "now" ? "now" : l.trigger.kind === "clock" ? `${fmtDayEt(iso(l.trigger.at))} · ${fmtEt(iso(l.trigger.at))}` : l.trigger.kind}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="small muted">{ticket.blockedReason ?? "Nothing to do at these settings."}</p>
              )}
              {method !== "hedge" && method !== "floor" ? (
                <p className="tiny faint">Each leg is a transaction built and simulated by Brace, then signed in your wallet; legs that are due later are signed when they are due.</p>
              ) : null}
            </div>

            <div className={h.block}>
              <span className={h.label}>Fees</span>
              <dl className={h.costs}>
                <Cost k="Phoenix taker fees" v={ticket.cost.exchangeFees} />
                <Cost k={seed.flightRouted ? `Builder fee (${seed.builderFeeBps} bp)` : "Builder fee"} v={ticket.cost.builderFees} />
                <Cost k="Price impact (live book)" v={ticket.cost.impact} />
                {ticket.cost.premium ? <Cost k="Premium, venue fees in" v={ticket.cost.premium} /> : null}
                <Cost k="Solana network" v={ticket.cost.network} />
                <Cost k="Total" v={ticket.cost.total} strong />
              </dl>
            </div>

            <div className={h.block}>
              <span className={h.label}>After the release</span>
              <p className="small">{afterLine(method, ticket, { symbol: p.symbol, side: p.side, size: p.size, kept, windowEnd, restore, quote, isolated: p.marginMode === "isolated" })}</p>
            </div>

            <ul className={h.caveats}>
              {ticket.caveats.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>

            <div className={h.act} data-testid="hedge-action">
              <Action data={data} method={method} ticket={ticket} lev={lev} shield={Math.min(shieldAmt, free)} world={world} worldOn={!!worldArgs} cover={cover} coverBuy={coverBuy} />
            </div>
          </div>
          <EfficiencyPanel
            method={method}
            name={info.name}
            ticket={ticket}
            quote={quote}
            priced={priced}
            breakEven={breakEven}
            rows={rows}
            replay={replayed}
            kind={history?.kind ?? null}
            curLev={curLev}
            lev={lev}
            kept={kept}
          />
        </div>
      </div>
      {history && replayed ? <ReplayPanel history={history} replay={replayed} method={method} name={info.name} symbol={p.symbol} side={p.side} lev={fmtLev(curLev)} /> : null}
    </section>
    <RiskIntel
      ctx={{
        symbol: p.symbol,
        side: p.side,
        notional: p.notional,
        event: { id: seed.event.id, title: seed.event.title, releaseAt: release },
        now: data.now,
        odds: { withEvent: ticket.before.withEvent, quiet: ticket.before.quiet },
        sd,
        annualVol: seed.model.annualVol,
        week: data.week,
      }}
      actions={actions}
      intel={intel}
      onPick={pick}
    />
    </>
  );
}

function actionLine(method: Method, t: Ticket, lev: number, quote: { outcome: string; contracts: number; venue: string } | null): string {
  switch (method) {
    case "timeout":
      return t.executable ? `Cut to ${fmtLev(lev)} before the print, restore after` : (t.blockedReason ?? "Nothing to cut");
    case "flat":
      return t.executable ? "Close it all before the print, reopen after" : (t.blockedReason ?? "Nothing to close");
    case "shield":
      return t.executable ? `Move ${fmtUsd(t.legs[0]?.amount ?? 0)} of margin in for the window` : (t.blockedReason ?? "Shield cannot run");
    case "hedge":
    case "floor":
      return quote ? `Buy ${quote.contracts.toLocaleString("en-US")} contracts on ${quote.venue}` : "Waiting for a live quote";
  }
}

function afterLine(
  method: Method,
  t: Ticket,
  a: { symbol: string; side: Side; size: number; kept: number; windowEnd: number; restore: Trigger; quote: { outcome: string; payout: number; premium: number } | null; isolated: boolean },
): string {
  const at = a.restore.kind === "clock" ? fmtEt(iso(a.restore.at)) : "the window's end";
  const cut = a.size * (1 - a.kept);
  // Putting size back on is a buy for a long and a sell for a short.
  const verb = a.side === "long" ? "buy" : "sell";
  switch (method) {
    case "timeout":
      return t.executable
        ? `At ${at} Brace asks your wallet to sign the restore: ${verb} ${cut.toPrecision(3)} ${a.symbol} at the post-print price. You are back at full size, having sat out ${Math.round((1 - a.kept) * 100)}% of the move either way.`
        : "Nothing to restore.";
    case "flat":
      return t.executable
        ? `At ${at} Brace asks your wallet to sign the reopen: ${verb} ${a.size.toPrecision(3)} ${a.symbol} at the post-print price. You miss the whole move, up or down.${a.isolated ? " On an isolated position the reopen needs margin in the subaccount again; its ticket simulates first and says so if any is missing." : ""}`
        : "Nothing to reopen.";
    case "shield":
      return t.executable ? `At ${at} Brace asks your wallet to sign the move back to cross. The position keeps its full size throughout.` : "Nothing moves.";
    case "hedge":
      return a.quote
        ? `World settles the bracket after the decision. If ${a.quote.outcome}, ${fmtUsd(a.quote.payout)} lands in your wallet (World routes it through its CASH token); if not, the ${fmtUsd(a.quote.premium, { cents: true })} is spent. Your Phoenix position is untouched either way.`
        : "With no live quote there is nothing to settle.";
    case "floor":
      return a.quote
        ? `The round settles at its close on Chainlink's 60-second average. If ${a.quote.outcome}, ${fmtUsd(a.quote.payout)} lands in your wallet as CASH; if not, the ${fmtUsd(a.quote.premium, { cents: true })} is spent. Your Phoenix position is untouched either way.`
        : "With no live quote there is nothing to settle.";
  }
}

function chartSummary(rows: ReturnType<typeof scenarioRows>, name: string, hedge: boolean): string {
  const big = rows[0];
  const flat = rows[2];
  const w = hedge && big.withHit !== null ? `${pnl(big.withHit)} with ${name} if the bracket lands, ${pnl(big.with)} if it misses` : `${pnl(big.with)} with ${name}`;
  return `Profit and loss through the window. A 3σ move against the position: ${pnl(big.hold)} held as it is, ${w}. No move: ${pnl(flat.hold)} held, ${pnl(flat.with)} with ${name}.`;
}

function ScenarioTable({ rows, mark, name, hedge, priced }: { rows: ReturnType<typeof scenarioRows>; mark: number; name: string; hedge: boolean; priced: boolean }) {
  return (
    <div className={`${h.panel} ${h.tableWrap}`}>
      <table className={h.table}>
        <caption className="sr-only">Profit and loss by scenario</caption>
        <thead>
          <tr>
            <th scope="col">Scenario</th>
            <th scope="col">Price</th>
            <th scope="col">Held as is</th>
            {hedge ? (
              <>
                <th scope="col">{name}, lands</th>
                <th scope="col">{name}, misses</th>
              </>
            ) : (
              <th scope="col">With {name}</th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} data-k={r.key}>
              <th scope="row">{r.label}</th>
              <td className="num">
                {fmtPrice(mark * (1 + r.move))}
                <small>{r.move === 0 ? "" : ` ${r.move > 0 ? "+" : "−"}${fmtPct(Math.abs(r.move), 1)}`}</small>
              </td>
              <td className="num" data-sign={Math.sign(Math.round(r.hold * 100))}>
                {pnl(r.hold)}
              </td>
              {hedge ? (
                <>
                  <td className="num" data-sign={Math.sign(Math.round((r.withHit ?? 0) * 100))}>
                    {r.withHit === null ? "—" : pnl(r.withHit)}
                  </td>
                  <td className="num" data-sign={Math.sign(Math.round(r.with * 100))}>
                    {pnl(r.with)}
                  </td>
                </>
              ) : (
                <td className="num" data-sign={priced ? Math.sign(Math.round(r.with * 100)) : undefined}>
                  {priced ? pnl(r.with) : "—"}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Cost({ k, v, strong }: { k: string; v: number; strong?: boolean }) {
  return (
    <div className={h.costRow} data-strong={strong ? "" : undefined}>
      <dt>{k}</dt>
      <dd className="num">{v > 0 && v < 0.01 ? "<$0.01" : `$${v.toFixed(2)}`}</dd>
    </div>
  );
}

/** Whose position this is: the trader's own (from the saved book) or a sample on a live market, with the sample's controls. */
function PositionBar({ data, go, hrefWith }: { data: StudioData; go: (patch: Record<string, string | null>) => void; hrefWith: (patch: Record<string, string | null>) => string }) {
  const { sample, mine, seed, maxLeverage } = data;
  const symbols = [...new Set([...(sample ? [sample.symbol] : []), ...UPDOWN_ASSETS])];
  return (
    <div className={h.posBar}>
      {mine && mine.positions.length ? (
        <nav className={h.mine} aria-label="Position to price">
          <span className={h.label}>Your positions</span>
          <div className={h.chips}>
            {mine.positions.map((x) => (
              <Link
                key={x.key}
                className={h.chip}
                href={hrefWith({ pos: x.key, sym: null, side: null, lev: null, margin: null, m: null, t: null })}
                replace
                scroll={false}
                aria-current={!sample && seed.key === x.key ? "true" : undefined}
              >
                {x.symbol} <span className="side" data-side={x.side}>{x.side}</span> <span className="num faint">{fmtLev(x.leverage)}</span>
              </Link>
            ))}
            <Link className={h.chip} href={hrefWith({ pos: null, a: null, sym: "SOL", side: "long", lev: "20", margin: "1000", m: null, t: null })} replace scroll={false} aria-current={sample ? "true" : undefined}>
              Sample
            </Link>
          </div>
        </nav>
      ) : null}
      {sample ? (
        <div className={h.sample}>
          <div className={h.sampleNote}>
            <span className={h.sampleChip}>Sample</span>
            <span className="small muted">
              {mine?.error
                ? mine.error
                : mine
                  ? "No open Phoenix positions in your book. This sample is an isolated position on the live market, priced by the same engine."
                  : "A sample isolated position on the live Phoenix market. Sign in or connect a wallet to price your own positions."}
            </span>
          </div>
          <div className={h.sampleControls}>
            <label className={h.ctl}>
              <span className={h.label}>Market</span>
              <select className="input" value={sample.symbol} onChange={(e) => go({ sym: e.target.value, pos: null })}>
                {symbols.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <Seg label="Side" value={sample.side} options={[["long", "Long"], ["short", "Short"]]} onChange={(v) => go({ side: v })} />
            <Seg
              label="Leverage"
              value={String(sample.leverage)}
              options={SAMPLE_LEVERAGES.filter((l) => !maxLeverage || l <= maxLeverage).map((l) => [String(l), `${l}x`])}
              onChange={(v) => go({ lev: v, t: null })}
            />
            <Seg label="Margin" value={String(sample.margin)} options={SAMPLE_MARGINS.map((m) => [String(m), fmtUsd(m)])} onChange={(v) => go({ margin: v })} />
          </div>
        </div>
      ) : (
        <p className="small muted">
          Your {seed.position.symbol} position, read from Phoenix just now.{" "}
          <Link className="link" href={`/w/${encodeURIComponent(seed.authority)}`} prefetch={false}>
            Open the book
          </Link>
        </p>
      )}
    </div>
  );
}

function Seg({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <fieldset className={h.seg}>
      <legend className={h.label}>{label}</legend>
      <div className={h.segRow}>
        {options.map(([v, l]) => (
          <button key={v} type="button" aria-pressed={value === v} onClick={() => value !== v && onChange(v)}>
            {l}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * The action. A sample has nothing to sign, and says so. For the trader's own
 * position, Hedge and Floor buy on World right here (the same quote, region
 * check and wallet signature as the ticket); Timeout, Go flat and Shield open
 * the full Neutralize ticket on that play, where the legs are simulated,
 * signed or armed and the restore is scheduled.
 */
function Action({
  data,
  method,
  ticket,
  lev,
  shield,
  world,
  worldOn,
  cover,
  coverBuy,
}: {
  data: StudioData;
  method: Method;
  ticket: Ticket;
  lev: number;
  /** Shield's amount as priced here, so the ticket opens on it. */
  shield: number;
  world: ReturnType<typeof useWorldCoverPanel>;
  worldOn: boolean;
  cover: ReturnType<typeof useCover>;
  coverBuy: ReturnType<typeof useCoverBuy>;
}) {
  const { seed } = data;
  const wallet = useWallet();
  const [open, setOpen] = useState(false);
  const info = methodInfo(method);
  if (data.sample) {
    return (
      <>
        <p className="small muted">This is a sample position, so there is nothing to sign. Your own positions price and act here once your book is connected.</p>
        <SignInButton label="Sign in to use your positions" />
      </>
    );
  }
  if (method === "hedge" || method === "floor") {
    const label = method === "hedge" ? "Buy the hedge" : "Buy the floor";
    return worldOn ? (
      <WorldCoverAction p={world} demo={false} authority={seed.authority} label={label} />
    ) : (
      <CoverAction cover={cover} buy={coverBuy} demo={false} authority={seed.authority} label={label} />
    );
  }
  if (!ticket.executable)
    return (
      <button className="btn btn-primary" type="button" disabled>
        {ticket.blockedReason ?? "Not available"}
      </button>
    );
  if (wallet.status !== "connected") return <WalletMenu label="Connect wallet to act" />;
  if (wallet.address !== seed.authority)
    return (
      <span className="small" role="alert">
        <span className="num">{wallet.address?.slice(0, 4)}…</span> does not own this book. Connect the wallet that holds the position.
      </span>
    );
  return (
    <>
      <button className="btn btn-primary" type="button" onClick={() => setOpen(true)} data-testid="open-ticket">
        Review and sign {method === "shield" ? "the margin move" : method === "flat" ? "the close" : "the cut"}
      </button>
      <span className="tiny faint">Opens the Neutralize ticket on {info.name}: it simulates every leg before your wallet signs.</span>
      {open ? <TicketDialog seed={seed} now={data.now} events={data.events} play={info.play} target={info.play === "timeout" ? lev : undefined}
          shield={method === "shield" ? shield : undefined}
          onClose={() => setOpen(false)}
        /> : null}
    </>
  );
}
