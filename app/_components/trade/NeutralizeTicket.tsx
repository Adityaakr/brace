"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { distanceForOdds } from "@/lib/odds";
import { jumpMixture } from "@/config/models";
import { newPlanId, boundRestore, updateLeg, type Plan, type PlanLeg } from "@/lib/trade/plans";
import { floorTicket, hedgeTicket, shieldAmountFor, shieldTicket, timeoutTicket, type CoverQuote } from "@/lib/trade/plays";
import { contextOf, type TicketSeed } from "@/lib/trade/seed";
import type { BuildRequest, BuildResult, PlayKind, Ticket, Trigger } from "@/lib/trade/types";
import { useWallet } from "@/lib/wallet/store";
import { fmtEt, fmtLev, fmtPct, fmtPrice, fmtProb, fmtUsd } from "../../_lib/format";
import { Countdown } from "../Countdown";
import { ModeledBadge, OddsFigure } from "../Odds";
import { ArmedPlays } from "./ArmedPlays";
import { TxReview } from "./TxReview";
import { upsertPlan } from "./usePlans";
import { useLeg, type DoneStatus } from "./useLeg";
import { WalletMenu } from "./WalletMenu";
import s from "./ticket.module.css";

const MIN = 60_000;
const PLAYS: { id: PlayKind; name: string; tag: string }[] = [
  { id: "timeout", name: "Timeout", tag: "Best for prints" },
  { id: "shield", name: "Shield", tag: "No trading fees" },
  { id: "hedge", name: "Hedge", tag: "Keep full size" },
  { id: "floor", name: "Floor", tag: "Hard cap" },
];
const SLIPPAGE = [25, 50, 100, 200];

type CutWhen = "now" | "t-5" | "t-15";
type RestoreWhen = "window-end" | "t+30" | "t+120" | "manual";

const iso = (ms: number) => new Date(ms).toISOString();

export function NeutralizeTicket({
  seed,
  serverNow,
  events,
  address,
}: {
  seed: TicketSeed;
  serverNow: number;
  events: { id: string; short: string; releaseAt: number }[];
  address: string;
}) {
  const ctx = useMemo(() => contextOf(seed), [seed]);
  const p = seed.position;
  const release = seed.event.releaseAt;
  const windowEnd = release + (seed.model.windowMinutes - seed.model.releaseOffsetMinutes) * MIN;
  const curLev = p.collateral > 0 ? p.notional / p.collateral : 0;

  const [play, setPlay] = useState<PlayKind>("timeout");
  const defaultTarget = Math.max(1, Math.min(5, Math.floor(curLev / 2) || 1));
  const [target, setTarget] = useState(defaultTarget);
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
  const [shieldAmt, setShieldAmt] = useState(suggestedShield);

  const cutTrigger: Trigger =
    cutWhen === "now" ? { kind: "now" } : { kind: "clock", at: release - (cutWhen === "t-5" ? 5 : 15) * MIN };
  const restoreAt = restoreWhen === "window-end" ? windowEnd : restoreWhen === "t+30" ? release + 30 * MIN : release + 120 * MIN;
  const restoreTrigger: Trigger = { kind: "clock", at: restoreAt };

  const quote = useCoverQuote(play, seed);

  const ticket: Ticket = useMemo(() => {
    switch (play) {
      case "timeout":
        return timeoutTicket(ctx, { targetLeverage: target, cut: cutTrigger, restore: restoreTrigger, slippageBps: slip });
      case "shield":
        return shieldTicket(ctx, { amount: shieldAmt, shield: cutTrigger, unshield: restoreTrigger });
      case "hedge":
        return hedgeTicket(ctx, quote);
      case "floor":
        return floorTicket(ctx, quote);
    }
    // cutTrigger/restoreTrigger are derived from the deps below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [play, ctx, target, cutWhen, restoreWhen, slip, shieldAmt, quote]);

  const legs: PlanLeg[] = useMemo(() => {
    const ls = ticket.legs.map((l) => ({ ...l, status: "armed" as const }));
    return restoreWhen === "manual" ? ls.slice(0, 1) : ls;
  }, [ticket, restoreWhen]);

  const wallet = useWallet();
  const owner = wallet.address === seed.authority;
  const [armed, setArmed] = useState<string | null>(null);
  const [planId] = useState(() => newPlanId(Date.now()));

  const basePlan = useCallback(
    (ls: PlanLeg[]): Plan => ({
      id: planId,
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
    }),
    [planId, play, seed, p, slip],
  );

  const onFirstLegDone = useCallback(
    (_req: BuildRequest, build: BuildResult, status: DoneStatus) => {
      let plan = basePlan(legs);
      const first = plan.legs[0];
      plan = updateLeg(plan, first.id, { status: "done", signature: status.signature, doneAt: Date.now() });
      if (first.kind === "cut" && build.fill) plan = boundRestore(plan, build.fill.filled);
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

  const t = ticket;
  const better = t.after.withEvent < t.before.withEvent;

  return (
    <div className={s.layout}>
      <section className={`card ${s.hero}`} aria-labelledby="nz-h">
        <div className={s.heroTop}>
          <div className="stack" style={{ "--gap": "6px" } as React.CSSProperties}>
            <span className="eyebrow">Neutralize · {seed.event.title}</span>
            <h1 id="nz-h" className={s.title}>
              {p.symbol} <span className="side" data-side={p.side}>{p.side}</span>{" "}
              <span className="num faint">{fmtLev(curLev)}</span>
            </h1>
            <p className="small muted">
              {fmtUsd(p.notional)} notional · {fmtUsd(p.collateral)} margin · {p.marginMode}
              {seed.demo ? " · demo book" : ""}
            </p>
          </div>
          <div className={s.heroClock}>
            <span className="tiny faint">Print {fmtEt(iso(release))} ET</span>
            <Countdown to={iso(release)} serverNow={serverNow} className={`num ${s.cd}`} />
          </div>
        </div>
        <nav className={s.events} aria-label="Event">
          {events.map((e) => (
            <Link
              key={e.id}
              href={`?e=${e.id}`}
              className={s.evt}
              aria-current={e.id === seed.event.id ? "page" : undefined}
              scroll={false}
              replace
            >
              {e.short}
            </Link>
          ))}
        </nav>
        <div className={s.nowOdds}>
          <span className="small muted">Liq odds through the window now</span>
          <OddsFigure p={t.before.withEvent} size="lg" />
          <span className="small faint">
            vs <span className="num">{fmtProb(t.before.quiet)}</span> on a quiet day · liq at{" "}
            <span className="num">{fmtPrice(t.before.liquidationPrice)}</span> ({fmtPct(t.before.distance, 2)} away)
          </span>
          <ModeledBadge />
        </div>
      </section>

      <div className={s.tabs} role="tablist" aria-label="Choose a play">
        {PLAYS.map((x) => (
          <button
            key={x.id}
            role="tab"
            type="button"
            aria-selected={play === x.id}
            className={s.tab}
            onClick={() => setPlay(x.id)}
          >
            <strong>{x.name}</strong>
            <span className="tiny faint">{x.tag}</span>
          </button>
        ))}
      </div>

      <section className={`card ${s.ticket}`} role="tabpanel" aria-label={`${play} ticket`}>
        <h2 className={s.headline}>{t.headline}</h2>

        {play === "timeout" ? (
          <div className={s.controls}>
            <label className={s.field}>
              <span className="small">
                Cut to <strong className="num">{fmtLev(target)}</strong> for the window
              </span>
              <input
                type="range"
                min={1}
                max={Math.max(1, Math.floor(curLev))}
                step={0.5}
                value={target}
                onChange={(e) => setTarget(Number(e.target.value))}
                aria-valuetext={`${target}x`}
              />
              <span className={s.presets}>
                {[2, 3, 5, 10].filter((x) => x < curLev).map((x) => (
                  <button key={x} type="button" className="chip" aria-pressed={target === x} onClick={() => setTarget(x)}>
                    {x}x
                  </button>
                ))}
              </span>
            </label>
            <Seg
              label="Cut"
              value={cutWhen}
              onChange={setCutWhen}
              options={[
                ["now", "Now"],
                ["t-5", `5 min before (${fmtEt(iso(release - 5 * MIN))})`],
                ["t-15", `15 min before`],
              ]}
            />
            <Seg
              label="Restore"
              value={restoreWhen}
              onChange={setRestoreWhen}
              options={[
                ["window-end", `Window end (${fmtEt(iso(windowEnd))})`],
                ["t+30", "30 min after"],
                ["t+120", "2 h after"],
                ["manual", "I'll restore myself"],
              ]}
            />
            <Seg
              label="Slippage cap"
              value={String(slip)}
              onChange={(v) => setSlip(Number(v))}
              options={SLIPPAGE.filter((b) => b <= seed.maxSlippageBps).map((b) => [String(b), `${(b / 100).toFixed(2)}%`])}
            />
          </div>
        ) : null}

        {play === "shield" ? (
          <div className={s.controls}>
            <label className={s.field}>
              <span className="small">
                Move <strong className="num">{fmtUsd(Math.min(shieldAmt, free))}</strong> of free cross margin into this position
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
                {fmtUsd(free)} free in cross. {suggestedShield > 0 ? `${fmtUsd(suggestedShield)} brings event odds near 2%.` : ""}
              </span>
            </label>
            <Seg
              label="Move in"
              value={cutWhen}
              onChange={setCutWhen}
              options={[
                ["now", "Now"],
                ["t-5", "5 min before"],
                ["t-15", "15 min before"],
              ]}
            />
            <Seg
              label="Move back"
              value={restoreWhen}
              onChange={setRestoreWhen}
              options={[
                ["window-end", "Window end"],
                ["t+120", "2 h after"],
                ["manual", "Leave it in"],
              ]}
            />
          </div>
        ) : null}

        <dl className={s.grid}>
          <div>
            <dt>Cost</dt>
            <dd className="num">{fmtUsd(t.cost.total, { cents: true })}</dd>
          </div>
          <div>
            <dt>Liq odds after</dt>
            <dd>
              <OddsFigure p={t.after.withEvent} size="md" />
              {better ? <span className="tiny faint"> from {fmtProb(t.before.withEvent)}</span> : null}
            </dd>
          </div>
          <div>
            <dt>Worst case</dt>
            <dd className="num">
              {fmtUsd(t.worstCase)} <span className="tiny faint">vs {fmtUsd(t.worstCaseWithout)}</span>
            </dd>
          </div>
          <div>
            <dt>Liq price after</dt>
            <dd className="num">{Number.isFinite(t.after.liquidationPrice) ? fmtPrice(t.after.liquidationPrice) : "none"}</dd>
          </div>
        </dl>
        <p className={s.keep}>{t.keep}</p>

        <details className={s.breakdown}>
          <summary className="small">Cost breakdown</summary>
          <dl>
            <Row k="Phoenix taker fees" v={t.cost.exchangeFees} />
            <Row k={seed.flightRouted ? `Builder fee (${seed.builderFeeBps} bp, Flight)` : "Builder fee"} v={t.cost.builderFees} />
            <Row k="Price impact (live book)" v={t.cost.impact} />
            <Row k="Solana network" v={t.cost.network} />
            {t.cost.premium ? <Row k="Premium incl. venue fees" v={t.cost.premium} /> : null}
          </dl>
          <p className="tiny faint">
            Worst case is a 3σ move through the window ({fmtPct(Math.sqrt(seed.model.annualVol ** 2 * (seed.model.windowMinutes / 525_600) + seed.model.jumpSd ** 2) * 3, 1)}),
            plus the play&apos;s cost.
          </p>
        </details>

        {legs.length ? (
          <ol className={s.legs} aria-label="Steps">
            {legs.map((l) => (
              <li key={l.id}>
                <span className={s.legDot} aria-hidden="true" />
                <span>{l.label}</span>
                <span className="tiny faint num">
                  {l.trigger.kind === "now" ? "now" : l.trigger.kind === "clock" ? `${fmtEt(iso(l.trigger.at))} ET` : l.trigger.kind}
                </span>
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

        <div className={s.cta}>
          {!t.executable ? (
            <p className="small muted">{t.blockedReason}</p>
          ) : seed.demo ? (
            <p className="small muted">
              Demo book: the ticket prices live, but there is nothing to sign. <WalletMenu compact label="Connect your wallet" /> to open your own book.
            </p>
          ) : wallet.status !== "connected" ? (
            <div className="row wrap">
              <WalletMenu label="Connect wallet to act" />
              <span className="tiny faint">Read-only until the owner wallet connects. You sign every step.</span>
            </div>
          ) : !owner ? (
            <p className="small" role="alert">
              Connected wallet <span className="num">{wallet.address?.slice(0, 4)}…</span> does not own this book.{" "}
              <Link className="link" href={`/w/${wallet.address}`}>
                Open your book
              </Link>
            </p>
          ) : armed ? (
            <p className={s.good} role="status">
              Armed. Brace will ask your wallet to sign each step on time; keep this tab open or come back then.
            </p>
          ) : leg.state.phase === "idle" ? (
            <button className="btn btn-primary" type="button" onClick={act}>
              {legs[0]?.trigger.kind === "now" ? `Review ${legs[0].kind === "shield" ? "margin move" : "cut"}` : "Arm this play"}
            </button>
          ) : null}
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
      </section>

      <ArmedPlays authority={seed.authority} address={address} />
    </div>
  );
}

function Row({ k, v }: { k: string; v: number }) {
  return (
    <div className={s.row}>
      <dt className="small muted">{k}</dt>
      <dd className="num small">{v > 0 && v < 0.01 ? "<$0.01" : `$${v.toFixed(2)}`}</dd>
    </div>
  );
}

function Seg<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: [T, string][];
}) {
  return (
    <fieldset className={s.seg}>
      <legend className="small">{label}</legend>
      <div className={s.segRow}>
        {options.map(([v, l]) => (
          <button key={v} type="button" className={s.segBtn} aria-pressed={value === v} onClick={() => onChange(v)}>
            {l}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Hedge/Floor quotes come from the markets service (Kalshi/World via
 * brace-markets) at GET /api/markets/quote. Until it answers, the ticket shows
 * the play as quote-unavailable rather than inventing a price.
 */
function useCoverQuote(play: PlayKind, seed: TicketSeed): CoverQuote | null {
  const [quote, setQuote] = useState<{ key: string; q: CoverQuote | null } | null>(null);
  const key = `${play}:${seed.event.id}:${seed.position.symbol}:${seed.position.side}:${Math.round(seed.position.notional)}`;
  useEffect(() => {
    if (play !== "hedge" && play !== "floor") return;
    const ac = new AbortController();
    const qs = new URLSearchParams({
      play,
      event: seed.event.id,
      symbol: seed.position.symbol,
      side: seed.position.side,
      notional: String(Math.round(seed.position.notional)),
      collateral: String(Math.round(seed.position.collateral)),
      mark: String(seed.position.markPrice),
    });
    fetch(`/api/markets/quote?${qs}`, { signal: ac.signal })
      .then((r) => (r.ok ? (r.json() as Promise<CoverQuote>) : null))
      .then((q) => setQuote({ key, q: q && typeof q.premium === "number" ? q : null }))
      .catch(() => setQuote({ key, q: null }));
    return () => ac.abort();
  }, [play, key, seed]);
  return quote?.key === key ? quote.q : null;
}

async function askNotify() {
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "default") await Notification.requestPermission();
  } catch {
    /* unsupported */
  }
}
