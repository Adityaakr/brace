"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { distanceForOdds } from "@/lib/odds";
import { jumpMixture } from "@/config/models";
import { newPlanId, boundRestore, updateLeg, type Plan, type PlanLeg } from "@/lib/trade/plans";
import { floorTicket, hedgeTicket, shieldAmountFor, shieldTicket, timeoutTicket } from "@/lib/trade/plays";
import { contextOf, type TicketSeed } from "@/lib/trade/seed";
import type { BuildRequest, BuildResult, PlayKind, Ticket, Trigger } from "@/lib/trade/types";
import { useWallet } from "@/lib/wallet/store";
import { BAND_LABEL, band, cssPct, fmtDayEt, fmtDowEt, fmtEt, fmtLev, fmtPct, fmtPrice, fmtProb, fmtUsd } from "../../_lib/format";
import { Countdown } from "../Countdown";
import { Icon } from "../Icon";
import { ModeledBadge } from "../Odds";
import { ArmedPlays } from "./ArmedPlays";
import { LegMark } from "./LegMark";
import { CoverAction, CoverDetails, useCoverBuy } from "./CoverPanel";
import {
  PLAYS,
  actionSummary,
  compareRows,
  distanceMeter,
  keptFraction,
  playStatus,
  recommend,
  timeline,
  verdict,
  type CompareRow,
  type DistanceMeter,
  type Timeline,
} from "./neutralize";
import { TxReview } from "./TxReview";
import { upsertPlan } from "./usePlans";
import { useLeg, type DoneStatus } from "./useLeg";
import { RestoreReminder } from "./RestoreReminder";
import { cutDoneOf, restoreOffset, type CutDone } from "./restore";
import { toCoverQuote, useCover } from "./useCover";
import { WalletMenu } from "./WalletMenu";
import { worldCoverQuote } from "@/lib/world/browser";
import { updownAsset, worldEventFor } from "@/lib/world/events";
import { useWorldCoverPanel, WorldCoverAction, WorldCoverDetails } from "../world/WorldCover";
import type { WorldCoverArgs } from "../world/useWorldCover";
import n from "./neutralize.module.css";
import s from "./ticket.module.css";

const MIN = 60_000;
const SLIPPAGE = [25, 50, 100, 200];

type CutWhen = "now" | "t-5" | "t-15";
type RestoreWhen = "window-end" | "t+30" | "t+120" | "manual";

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * Neutralize one position through one release. Reads top to bottom as the
 * decision: the risk now (odds, distance to liquidation against a 3σ move), the
 * method (with the recommended one and why), what changes (before → after),
 * when it happens (timeline), and one action bar that says exactly what the
 * button will do. Every figure comes from lib/trade/plays.ts, repriced locally
 * on each control change.
 *
 * `variant="sheet"` fills the terminal's dialog (its own scroll and a pinned
 * action bar); `variant="page"` sits in the /w/…/n/… page with the bar sticky
 * to the viewport.
 */
export function NeutralizeTicket({
  seed,
  serverNow,
  events,
  onEvent,
  variant = "page",
  initialPlay,
  initialTarget,
  initialShield,
}: {
  seed: TicketSeed;
  serverNow: number;
  events: { id: string; short: string; releaseAt: number }[];
  /** Switch events in place (the terminal's drawer) instead of navigating with `?e=`. */
  onEvent?: (id: string) => void;
  variant?: "page" | "sheet";
  /** Open on this play instead of the recommended one (a Blink's "Hedge" link). */
  initialPlay?: PlayKind;
  /** Timeout's starting target leverage ("Fix my odds": the largest leverage under the accepted odds through the hold). */
  initialTarget?: number;
  /** Shield's starting amount in USD, capped at the free cross margin. */
  initialShield?: number;
}) {
  const ctx = useMemo(() => contextOf(seed), [seed]);
  const p = seed.position;
  const release = seed.event.releaseAt;
  const windowEnd = release + (seed.model.windowMinutes - seed.model.releaseOffsetMinutes) * MIN;
  const curLev = p.collateral > 0 ? p.notional / p.collateral : 0;

  const defaultTarget = Math.max(1, Math.min(5, Math.floor(curLev / 2) || 1));
  // 0 is "Flat": close the whole position before the print and reopen it after (the Hedge section's "Go flat").
  // Others floor to the slider's half steps: "Fix my odds" passes the largest leverage under its odds, never round up past it.
  const [target, setTarget] = useState(() =>
    initialTarget === 0 ? 0 : initialTarget && initialTarget >= 1 && initialTarget < curLev ? Math.floor(initialTarget * 2) / 2 : defaultTarget,
  );
  const [cutWhen, setCutWhen] = useState<CutWhen>(serverNow > release - 5 * MIN ? "now" : "t-5");
  const [restoreWhen, setRestoreWhen] = useState<RestoreWhen>("window-end");
  const [slip, setSlip] = useState(seed.defaultSlippageBps);
  const free = seed.crossFreeCollateral;
  const suggestedShield = useMemo(() => {
    // Enough margin to bring event odds under 2%, capped at what cross can spare.
    const d = distanceForOdds(
      0.02,
      p.side,
      { annualVol: seed.model.annualVol, jump: jumpMixture(seed.model.jumpSd) },
      { minutes: seed.model.windowMinutes, releaseAt: seed.model.releaseOffsetMinutes },
    );
    return Math.round(shieldAmountFor(ctx, d, free));
  }, [ctx, free, p.side, seed.model]);
  // A caller that already priced a Shield amount (the Hedge section) opens on it, so the ticket signs what was shown.
  const [shieldAmt, setShieldAmt] = useState(() =>
    initialShield !== undefined && Number.isFinite(initialShield) && initialShield > 0 ? Math.min(Math.round(initialShield), Math.floor(free)) : suggestedShield,
  );

  const cutTrigger: Trigger = useMemo(
    () => (cutWhen === "now" ? { kind: "now" } : { kind: "clock", at: release - (cutWhen === "t-5" ? 5 : 15) * MIN }),
    [cutWhen, release],
  );
  const restoreTrigger: Trigger = useMemo(() => {
    const at = restoreWhen === "window-end" || restoreWhen === "manual" ? windowEnd : restoreWhen === "t+30" ? release + 30 * MIN : release + 120 * MIN;
    return { kind: "clock", at };
  }, [restoreWhen, windowEnd, release]);

  // Timeout and Shield at the current settings: priced together so the method
  // picker can recommend one and every card shows its own odds after.
  const timeoutT = useMemo(
    () => timeoutTicket(ctx, { targetLeverage: target, cut: cutTrigger, restore: restoreTrigger, slippageBps: slip }),
    [ctx, target, cutTrigger, restoreTrigger, slip],
  );
  const shieldT = useMemo(() => shieldTicket(ctx, { amount: shieldAmt, shield: cutTrigger, unshield: restoreTrigger }), [ctx, shieldAmt, cutTrigger, restoreTrigger]);
  const rec = useMemo(() => recommend(timeoutT, shieldT, seed.event.short), [timeoutT, shieldT, seed.event.short]);
  const [play, setPlay] = useState<PlayKind>(initialPlay ?? rec.play);

  // World covers the Fed (Hedge: the bracket that hurts this side) and the
  // release hour of SOL, BTC, ETH, XRP and HYPE (Floor: the hourly Down round).
  // Everything else keeps the venue-agnostic quote (Kalshi where it is shown).
  const liqPrice = timeoutT.before.liquidationPrice;
  // The margin at risk through this release: the whole margin when the stress
  // move reaches liquidation, else the loss that move would cause.
  const atRisk = timeoutT.worstCaseWithout;
  const worldArgs: WorldCoverArgs | null = useMemo(() => {
    const covered = play === "hedge" ? !!worldEventFor(seed.event.id) : play === "floor" ? !!updownAsset(p.symbol) : false;
    if (!covered) return null;
    return { kind: play as "hedge" | "floor", eventId: seed.event.id, side: p.side, symbol: p.symbol, payoutUsd: Math.max(1, Math.round(atRisk)), slippageBps: 100 };
  }, [play, seed.event.id, p.symbol, p.side, atRisk]);
  const worldCover = useWorldCoverPanel(worldArgs);
  const cover = useCover((play === "hedge" || play === "floor") && !worldArgs ? play : null, seed, liqPrice, windowEnd);
  const quote = useMemo(() => {
    if (worldArgs) return worldCover.q ? worldCoverQuote(worldCover.q) : null;
    return cover.ticket ? toCoverQuote(cover.ticket, cover.gate) : null;
  }, [worldArgs, worldCover.q, cover.ticket, cover.gate]);
  const coverBuy = useCoverBuy(cover);

  const ticket: Ticket = useMemo(() => {
    switch (play) {
      case "timeout":
        return timeoutT;
      case "shield":
        return shieldT;
      case "hedge":
        return hedgeTicket(ctx, quote);
      case "floor":
        return floorTicket(ctx, quote);
    }
  }, [play, ctx, timeoutT, shieldT, quote]);

  const legs: PlanLeg[] = useMemo(() => {
    const ls = ticket.legs.map((l) => ({ ...l, status: "armed" as const }));
    return restoreWhen === "manual" ? ls.slice(0, 1) : ls;
  }, [ticket, restoreWhen]);

  const wallet = useWallet();
  const owner = wallet.address === seed.authority;
  const [armed, setArmed] = useState<string | null>(null);
  const [cutDone, setCutDone] = useState<CutDone | null>(null);

  // Timeout v1: the original size and when the one-tap restore link goes out.
  const timeoutFacts = useMemo(() => {
    if (play !== "timeout" || restoreWhen === "manual" || restoreTrigger.kind !== "clock") return undefined;
    const offsetMin = restoreOffset(restoreTrigger.at - release);
    return { originalSize: p.size, targetLeverage: target, eventShort: seed.event.short, offsetMin, restoreAt: release + offsetMin * MIN };
  }, [play, restoreWhen, restoreTrigger, release, p.size, target, seed.event.short]);

  const basePlan = useCallback(
    (ls: PlanLeg[]): Plan => ({
      id: newPlanId(Date.now()),
      play,
      authority: seed.authority,
      symbol: p.symbol,
      subaccountIndex: p.subaccountIndex,
      positionSide: p.side,
      eventId: seed.event.id,
      eventTitle: seed.event.title,
      slippageBps: slip,
      createdAt: Date.now(),
      legs: ls,
      timeout: timeoutFacts,
    }),
    [play, seed, p, slip, timeoutFacts],
  );

  const onFirstLegDone = useCallback(
    (_req: BuildRequest, build: BuildResult, status: DoneStatus) => {
      let plan = basePlan(legs);
      const first = plan.legs[0];
      plan = updateLeg(plan, first.id, { status: "done", signature: status.signature, doneAt: Date.now() });
      if (first.kind === "cut" && build.fill) plan = boundRestore(plan, build.fill.filled);
      if (first.kind === "cut" && plan.timeout) setCutDone(cutDoneOf(plan, build.fill?.filled ?? first.order?.size ?? 0, status.signature));
      if (plan.legs.length > 1) {
        upsertPlan(plan);
        setArmed(plan.id);
        void askNotify();
      }
    },
    [basePlan, legs],
  );
  const leg = useLeg(onFirstLegDone);

  function requestFor(l: PlanLeg): BuildRequest | null {
    if (l.order) {
      return {
        action: "order",
        authority: seed.authority,
        symbol: p.symbol,
        subaccountIndex: p.subaccountIndex,
        side: l.order.side,
        size: l.order.size,
        reduceOnly: l.order.reduceOnly,
        slippageBps: slip,
      };
    }
    if (l.amount !== undefined && (l.kind === "shield" || l.kind === "unshield")) {
      return l.kind === "shield"
        ? { action: "transfer", authority: seed.authority, fromSubaccount: 0, toSubaccount: p.subaccountIndex, amount: l.amount }
        : { action: "transfer", authority: seed.authority, fromSubaccount: p.subaccountIndex, toSubaccount: 0, amount: l.amount };
    }
    return null;
  }

  function act() {
    const first = legs[0];
    if (!first) return;
    if (first.trigger.kind === "now") {
      const req = requestFor(first);
      if (req) void leg.review(req);
      return;
    }
    // Clock-triggered first leg: arm the whole plan; ArmedPlays prompts at the time.
    const plan = basePlan(legs);
    upsertPlan(plan);
    setArmed(plan.id);
    void askNotify();
  }

  // Reset any in-flight review when the ticket changes underneath it.
  const resetLeg = leg.reset;
  useEffect(() => {
    resetLeg();
  }, [ticket, resetLeg]);

  // Bring the simulation into view when a review starts: the bar's button just opened it.
  const reviewRef = useRef<HTMLDivElement>(null);
  const reviewing = leg.state.phase !== "idle";
  useEffect(() => {
    if (reviewing) reviewRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [reviewing]);

  const t = ticket;
  const status = playStatus(play, seed);
  const info = PLAYS.find((x) => x.id === play)!;
  const kept = keptFraction(t, curLev, target);
  const rows = compareRows(t, p.side, kept);
  const meter = distanceMeter(t, seed.model);
  const v = verdict(t, seed.event.short);
  const manual = restoreWhen === "manual";
  const firstTrigger = play === "hedge" || play === "floor" ? ({ kind: "now" } as Trigger) : cutTrigger;
  const tl = timeline({ play, release, windowEnd, first: firstTrigger, restore: restoreTrigger, manualRestore: manual });
  const summary = actionSummary({
    play,
    symbol: p.symbol,
    ticket: t,
    target,
    first: firstTrigger,
    restore: restoreTrigger,
    manualRestore: manual,
    shieldAmount: Math.min(shieldAmt, free),
  });
  const cardOdds: Record<PlayKind, number | null> = {
    timeout: timeoutT.executable ? timeoutT.after.withEvent : null,
    shield: shieldT.executable ? shieldT.after.withEvent : null,
    hedge: null,
    floor: null,
  };
  const Title = variant === "page" ? "h1" : "h2";

  return (
    <div className={n.root} data-variant={variant}>
      <div className={n.body} data-scroll>
        <div className={n.grid}>
          <div className={n.colA}>
            <section className={`card ${n.risk}`} aria-labelledby="nz-h">
              <div className={n.posHead}>
                <Title id="nz-h" className={n.title}>
                  {p.symbol} <span className="side" data-side={p.side}>{p.side}</span> <span className="num faint">{fmtLev(curLev)}</span>
                </Title>
                <p className={n.posMeta}>
                  <span className="num">{fmtUsd(p.notional)}</span> notional · <span className="num">{fmtUsd(p.collateral)}</span> margin · {p.marginMode}
                  {seed.demo ? " · demo book" : ""}
                </p>
              </div>

              <nav className={n.events} aria-label="Release to price">
                {events.map((e) => {
                  const cur = e.id === seed.event.id ? "page" : undefined;
                  const body = (
                    <>
                      <span>{e.short}</span>
                      <span className={n.evtDay}>{fmtDowEt(iso(e.releaseAt))}</span>
                    </>
                  );
                  return onEvent ? (
                    <button key={e.id} type="button" className={n.evt} aria-current={cur} onClick={() => onEvent(e.id)}>
                      {body}
                    </button>
                  ) : (
                    <Link key={e.id} href={`?e=${e.id}`} className={n.evt} aria-current={cur} scroll={false} replace>
                      {body}
                    </Link>
                  );
                })}
              </nav>

              <div className={n.eventRow}>
                <div className={n.eventName}>
                  <span className={n.label}>The print</span>
                  <strong>{seed.event.title}</strong>
                  <span className="small muted num">
                    {fmtDayEt(iso(release))} · {fmtEt(iso(release))}
                  </span>
                </div>
                <div className={n.clock}>
                  <span className={n.label}>Starts in</span>
                  <Countdown to={iso(release)} serverNow={serverNow} className={`num ${n.cd}`} />
                </div>
              </div>

              <div className={n.oddsNow}>
                <span className={n.label}>Liq odds through the window, now</span>
                <div className={n.oddsLine}>
                  <span className={`num ${n.oddsBig}`} data-band-text={band(t.before.withEvent)}>
                    {fmtProb(t.before.withEvent)}
                  </span>
                  <span className="chip" data-band={band(t.before.withEvent)}>
                    {BAND_LABEL[band(t.before.withEvent)]}
                  </span>
                </div>
                <span className="small muted">
                  vs <span className="num">{fmtProb(t.before.quiet)}</span> on a quiet day <ModeledBadge />
                </span>
              </div>

              <Meter m={meter} side={p.side} mark={p.markPrice} before={t.before.liquidationPrice} after={t.after.liquidationPrice} playName={info.name} eventShort={seed.event.short} />

              <p className={n.verdict} data-band={v.band}>
                <strong>{v.title}.</strong> {v.body}
              </p>
            </section>

          </div>

          <div className={n.colB}>
            <section className={n.methods} aria-labelledby="nz-m">
              <div className={n.secHead}>
                <h3 id="nz-m" className={n.h}>
                  Choose how
                </h3>
                <span className="tiny faint">Odds after, at these settings</span>
              </div>
              <div className={n.methodGrid} role="tablist" aria-label="Neutralize method">
                {PLAYS.map((x) => {
                  const st = playStatus(x.id, seed);
                  const after = cardOdds[x.id];
                  return (
                    <button
                      key={x.id}
                      role="tab"
                      type="button"
                      id={`nz-tab-${x.id}`}
                      aria-selected={play === x.id}
                      aria-controls="nz-panel"
                      className={n.method}
                      onClick={() => setPlay(x.id)}
                    >
                      <span className={n.mTop}>
                        <strong className={n.mName}>{x.name}</strong>
                        {rec.play === x.id ? <span className={n.rec}>Recommended</span> : null}
                      </span>
                      <span className={n.mWhat}>{x.what}</span>
                      <span className={n.mFoot}>
                        <span className={n.mStatus} data-tone={st.tone}>
                          {st.label}
                        </span>
                        {after !== null ? (
                          <span className={`num ${n.mOdds}`} data-band-text={band(after)}>
                            {fmtProb(after)}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className={n.why}>
                <strong>Why {PLAYS.find((x) => x.id === rec.play)!.name}:</strong> {rec.why}
              </p>
            </section>

            <section id="nz-panel" className={`card ${n.plan}`} role="tabpanel" aria-labelledby={`nz-tab-${play}`}>
              <header className={n.planHead}>
                <h3 className={n.headline}>{t.headline}</h3>
                <p className={n.status} data-tone={status.tone}>
                  <span className={n.mStatus} data-tone={status.tone}>
                    {status.label}
                  </span>{" "}
                  {status.note}
                </p>
              </header>

              {play === "timeout" ? (
                <label className={n.field}>
                  <span className={n.fieldHead}>
                    <span className="small muted">Leverage through the print</span>
                    <span className="num">
                      <span className="faint">{fmtLev(curLev)} →</span> <strong>{fmtLev(target)}</strong>
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, Math.floor(curLev))}
                    step={0.5}
                    value={target}
                    onChange={(e) => setTarget(Number(e.target.value))}
                    aria-valuetext={target === 0 ? "flat, 0x" : `${target}x`}
                  />
                  <span className={n.presets}>
                    {[0, 2, 3, 5, 10]
                      .filter((x) => x < curLev)
                      .map((x) => (
                        <button key={x} type="button" className={n.preset} aria-pressed={target === x} onClick={() => setTarget(x)}>
                          {x === 0 ? "Flat" : `${x}x`}
                        </button>
                      ))}
                  </span>
                </label>
              ) : null}

              {play === "shield" ? (
                <label className={n.field}>
                  <span className={n.fieldHead}>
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
                    {fmtUsd(free, { cents: true })} free in cross.{suggestedShield > 0 ? ` ${fmtUsd(suggestedShield)} brings event odds near 2%.` : ""}
                  </span>
                </label>
              ) : null}

              <Compare rows={rows} playName={info.name} />

              <TimelineView tl={tl} />

              <p className={n.keep}>{t.keep}</p>

              {play === "hedge" || play === "floor" ? worldArgs ? <WorldCoverDetails p={worldCover} /> : <CoverDetails cover={cover} buy={coverBuy} /> : null}

              <details className={n.adv}>
                <summary>
                  <span>Advanced</span>
                  <span className="tiny faint">{play === "timeout" ? "Timing, slippage, costs" : play === "shield" ? "Timing, costs" : "Costs and caveats"}</span>
                </summary>
                <div className={n.advBody}>
                  {play === "timeout" ? (
                    <>
                      <Seg
                        label="Cut"
                        value={cutWhen}
                        onChange={setCutWhen}
                        options={[
                          ["now", "Now"],
                          ["t-5", `5 min before · ${fmtEt(iso(release - 5 * MIN))}`],
                          ["t-15", `15 min before · ${fmtEt(iso(release - 15 * MIN))}`],
                        ]}
                      />
                      <Seg
                        label="Restore"
                        value={restoreWhen}
                        onChange={setRestoreWhen}
                        options={[
                          ["window-end", `Window end · ${fmtEt(iso(windowEnd))}`],
                          ["t+30", `30 min after · ${fmtEt(iso(release + 30 * MIN))}`],
                          ["t+120", `2 h after · ${fmtEt(iso(release + 120 * MIN))}`],
                          ["manual", "I'll restore myself"],
                        ]}
                      />
                      <Seg
                        label="Slippage cap"
                        value={String(slip)}
                        onChange={(x) => setSlip(Number(x))}
                        options={SLIPPAGE.filter((b) => b <= seed.maxSlippageBps).map((b) => [String(b), `${(b / 100).toFixed(2)}%`])}
                      />
                    </>
                  ) : null}
                  {play === "shield" ? (
                    <>
                      <Seg
                        label="Move in"
                        value={cutWhen}
                        onChange={setCutWhen}
                        options={[
                          ["now", "Now"],
                          ["t-5", `5 min before · ${fmtEt(iso(release - 5 * MIN))}`],
                          ["t-15", `15 min before · ${fmtEt(iso(release - 15 * MIN))}`],
                        ]}
                      />
                      <Seg
                        label="Move back"
                        value={restoreWhen}
                        onChange={setRestoreWhen}
                        options={[
                          ["window-end", `Window end · ${fmtEt(iso(windowEnd))}`],
                          ["t+120", `2 h after · ${fmtEt(iso(release + 120 * MIN))}`],
                          ["manual", "Leave it in"],
                        ]}
                      />
                    </>
                  ) : null}
                  <div className={n.costs}>
                    <span className={n.label}>Cost breakdown</span>
                    <dl>
                      <Row k="Phoenix taker fees" v={t.cost.exchangeFees} />
                      <Row k={seed.flightRouted ? `Builder fee (${seed.builderFeeBps} bp, Flight)` : "Builder fee"} v={t.cost.builderFees} />
                      <Row k="Price impact (live book)" v={t.cost.impact} />
                      <Row k="Solana network" v={t.cost.network} />
                      {t.cost.premium ? <Row k="Premium incl. venue fees" v={t.cost.premium} /> : null}
                      <Row k="Total" v={t.cost.total} strong />
                    </dl>
                    <p className="tiny faint">
                      Worst case is a 3σ move through the window ({fmtPct(meter.stress, 1)}), plus the play&apos;s cost.
                    </p>
                  </div>
                  {legs.length ? (
                    <ol className={s.legs} aria-label="Steps">
                      {legs.map((l) => (
                        <li key={l.id}>
                          <LegMark trigger={l.trigger.kind} />
                          <span>{l.label}</span>
                          <span className="tiny faint num">{l.trigger.kind === "now" ? "now" : l.trigger.kind === "clock" ? fmtEt(iso(l.trigger.at)) : l.trigger.kind}</span>
                        </li>
                      ))}
                    </ol>
                  ) : null}
                  <ul className={s.caveats}>
                    {t.caveats.map((c) => (
                      <li key={c} className="tiny muted">
                        {c}
                      </li>
                    ))}
                  </ul>
                </div>
              </details>

              {play === "timeout" || play === "shield" ? (
                <div ref={reviewRef}>
                  <TxReview
                    state={leg.state}
                    onSign={() => void leg.sign()}
                    onCancel={leg.reset}
                    onRetry={() => {
                      const r = leg.state.phase !== "idle" ? leg.state.req : null;
                      if (r) void leg.review(r);
                    }}
                    signLabel={legs[0]?.kind === "cut" ? "Sign the cut" : "Sign"}
                  />
                </div>
              ) : null}
              {cutDone ? <RestoreReminder cut={cutDone} /> : null}
            </section>

            <ArmedPlays authority={seed.authority} />
          </div>
        </div>
      </div>

      <footer className={n.bar} data-testid="nz-action-bar">
        <p className={n.summary}>
          <span className={n.summaryLabel}>{info.name}</span> {!t.executable && (play === "timeout" || play === "shield") ? t.blockedReason : summary.text}
        </p>
        <div className={n.cta}>
          {(play === "hedge" || play === "floor") && worldArgs ? (
            <WorldCoverAction p={worldCover} demo={seed.demo} authority={seed.authority} label={play === "hedge" ? "Buy the hedge" : "Buy the floor"} />
          ) : play === "hedge" || play === "floor" ? (
            <CoverAction cover={cover} buy={coverBuy} demo={seed.demo} authority={seed.authority} label={play === "hedge" ? "Buy the hedge" : "Buy the floor"} />
          ) : !t.executable ? (
            <button className="btn btn-primary" type="button" disabled>
              {summary.button}
            </button>
          ) : seed.demo ? (
            <WalletMenu label="Connect your wallet" />
          ) : wallet.status !== "connected" ? (
            <WalletMenu label="Connect wallet to act" />
          ) : !owner ? (
            <span className="small" role="alert">
              <span className="num">{wallet.address?.slice(0, 4)}…</span> does not own this book.{" "}
              <Link className="link" href={`/w/${wallet.address}`}>
                Open yours
              </Link>
            </span>
          ) : armed ? (
            <span className={s.good} role="status">
              Armed. Brace asks your wallet to sign each step on time.
            </span>
          ) : leg.state.phase === "idle" ? (
            <button className="btn btn-primary" type="button" onClick={act}>
              {summary.button}
            </button>
          ) : (
            <span className="small muted">Check the simulation above, then sign.</span>
          )}
        </div>
      </footer>
    </div>
  );
}

function Meter({
  m,
  side,
  mark,
  before,
  after,
  playName,
  eventShort,
}: {
  m: DistanceMeter;
  side: "long" | "short";
  mark: number;
  before: number;
  after: number;
  playName: string;
  eventShort: string;
}) {
  const moved = Math.abs(m.afterAt - m.beforeAt) > 0.005;
  const away = (d: number) => (side === "long" && d >= 1 ? "out of reach" : `${fmtPct(Math.min(d, 9.99), 1)} away`);
  const liq = (x: number) => (Number.isFinite(x) && x > 0 ? fmtPrice(x) : "none");
  const label = `A 3σ ${eventShort} move is ${fmtPct(m.stress, 1)}. Liquidation is ${away(m.before)} now${moved ? `, ${away(m.after)} with ${playName}` : ""}.`;
  return (
    <div className={n.meter} role="img" aria-label={label}>
      <div className={n.meterHead}>
        <span className={n.label}>Distance to liquidation</span>
        <span className="tiny faint">
          {side === "long" ? "price down" : "price up"} from <span className="num">{fmtPrice(mark)}</span>
        </span>
      </div>
      <div className={n.track} aria-hidden="true">
        <span className={n.stress} style={{ width: cssPct(m.stressAt) }} data-hit={m.beforeInside ? "" : undefined} />
        <span className={n.pin} data-k="now" style={{ left: cssPct(m.beforeAt) }} />
        {moved ? <span className={n.pin} data-k="after" style={{ left: cssPct(m.afterAt) }} /> : null}
      </div>
      <ul className={n.legend} aria-hidden="true">
        <li>
          <i data-k="stress" data-hit={m.beforeInside ? "" : undefined} />
          3σ {eventShort} move <b className="num">{fmtPct(m.stress, 1)}</b>
        </li>
        <li>
          <i />
          Liq now <b className="num">{liq(before)}</b> <span className="faint">{away(m.before)}</span>
        </li>
        {moved ? (
          <li data-k="after">
            <i data-k="after" />
            With {playName} <b className="num">{liq(after)}</b> <span className="faint">{away(m.after)}</span>
          </li>
        ) : null}
      </ul>
    </div>
  );
}

function Compare({ rows, playName }: { rows: CompareRow[]; playName: string }) {
  return (
    <div className={n.compare} role="table" aria-label={`Before and after ${playName}`}>
      <div className={n.cHead} role="row">
        <span role="columnheader" className={n.cLabel}>
          <span className="sr-only">Figure</span>
        </span>
        <span role="columnheader">Now</span>
        <span role="columnheader">With {playName}</span>
      </div>
      {rows.map((r) => (
        <div key={r.key} className={n.cRow} role="row" data-better={r.better === null ? undefined : String(r.better)}>
          <span role="rowheader" className={n.cLabel}>
            {r.label}
          </span>
          <span role="cell" className={n.cVal}>
            <b className="num" data-band-text={r.beforeBand}>
              {r.before}
            </b>
            {r.beforeSub ? <small>{r.beforeSub}</small> : null}
          </span>
          <span role="cell" className={n.cVal} data-after="">
            <b className="num" data-band-text={r.afterBand}>
              {r.after}
            </b>
            {r.afterSub ? <small>{r.afterSub}</small> : null}
          </span>
        </div>
      ))}
    </div>
  );
}

function TimelineView({ tl }: { tl: Timeline }) {
  return (
    <div className={n.timeline}>
      <div className={n.secHead}>
        <span className={n.label}>When</span>
        <span className="tiny faint">{tl.covered}</span>
      </div>
      <ol className={n.tl} aria-label="Timeline">
        {tl.steps.map((st) => (
          <li key={st.key} data-k={st.key}>
            <span className={n.tlDot} aria-hidden="true">
              {st.key === "print" ? <span className="live-dot" /> : <Icon name={st.key === "act" ? "bolt" : "retry"} size={12} />}
            </span>
            <span className={n.tlLabel}>{st.label}</span>
            <span className={`num ${n.tlTime}`}>{st.time}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Row({ k, v, strong }: { k: string; v: number; strong?: boolean }) {
  return (
    <div className={n.costRow} data-strong={strong ? "" : undefined}>
      <dt>{k}</dt>
      <dd className="num">{v > 0 && v < 0.01 ? "<$0.01" : `$${v.toFixed(2)}`}</dd>
    </div>
  );
}

function Seg<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <fieldset className={n.seg}>
      <legend>{label}</legend>
      <div className={n.segRow}>
        {options.map(([v, l]) => (
          <button key={v} type="button" className={n.segBtn} aria-pressed={value === v} onClick={() => onChange(v)}>
            {l}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

async function askNotify() {
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "default") await Notification.requestPermission();
  } catch {
    /* unsupported */
  }
}
