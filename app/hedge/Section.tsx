import Link from "next/link";
import { Suspense } from "react";
import { fmtProb } from "../_lib/format";
import { requestNow } from "../_lib/time";
import { loadStudio, type Example, type StudioQuery } from "./data";
import { HedgeTabs, TabsRow } from "./_components/HedgeTabs";
import { Studio } from "./_components/Studio";
import { SampleSection, YourPositions } from "./_components/Yours";
import { loadIntel } from "./intel";
import { BraceBrief } from "../_components/ai/BraceBrief";
import { TABS, methodInfo, type HedgeTab } from "./methods";
import h from "./hedge.module.css";

type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * The Hedge and Neutralize section, one tab per route (/hedge, /hedge/neutralize):
 * what the tab does in one sentence, how it compares with the other, the
 * calculator on the trader's own position or a labelled sample, worked
 * examples priced live, and where the proof is. The header, the lede and the
 * comparison prerender; the calculator streams in per request.
 */
export function HedgeSection({ tab, searchParams }: { tab: HedgeTab; searchParams: Search }) {
  const me = TABS.find((t) => t.id === tab)!;
  return (
    <div className={`screen ${h.wrap}`}>
      <header className="screen-head" style={{ marginBottom: 0 }}>
        <div>
          <h1>Hedge and neutralize</h1>
          <p>
            Two ways through a scheduled release with a leveraged Phoenix position. Hedge it: keep the size and buy a World contract that pays if the release goes
            against you. Or neutralize it: shrink the position&apos;s own risk before the print and put it back after. Priced on your own position, signed in your own
            wallet.
          </p>
        </div>
      </header>
      <Suspense fallback={<TabsRow tab={tab} />}>
        <HedgeTabs tab={tab} />
      </Suspense>

      <div className={h.lede}>
        <section className={`card ${h.ledeCard}`} aria-labelledby="what-h">
          <span className="eyebrow">{me.label} in one sentence</span>
          <p id="what-h" className={h.ledeSentence}>
            {me.sentence}
          </p>
          <ol className={h.ledeList} aria-label="How it works">
            {(tab === "hedge" ? HEDGE_STEPS : NEUTRALIZE_STEPS).map((x, i) => (
              <li key={x[0]}>
                <span className={h.ledeN}>{i + 1}</span>
                <span>
                  <b>{x[0]}</b> {x[1]}
                </span>
              </li>
            ))}
          </ol>
        </section>
        <section className="card" aria-labelledby="which-h">
          <div className={h.ledeCard} style={{ paddingBottom: 8 }}>
            <span className="eyebrow">Which one</span>
            <h2 id="which-h" className="h2">
              Hedge or neutralize?
            </h2>
          </div>
          <div className={h.compareWrap}>
            <table className={h.compare}>
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">Question</span>
                  </th>
                  <th scope="col" data-on={tab === "hedge" ? "" : undefined}>
                    Hedge
                  </th>
                  <th scope="col" data-on={tab === "neutralize" ? "" : undefined}>
                    Neutralize
                  </th>
                </tr>
              </thead>
              <tbody>
                {COMPARE.map(([q, a, b]) => (
                  <tr key={q}>
                    <th scope="row">{q}</th>
                    <td data-on={tab === "hedge" ? "" : undefined}>{a}</td>
                    <td data-on={tab === "neutralize" ? "" : undefined}>{b}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <Suspense fallback={<div className={h.skeleton} aria-busy="true" />}>
        <Body tab={tab} searchParams={searchParams} />
      </Suspense>

      <section aria-labelledby="proof-h">
        <div className={h.sectionHead}>
          <h2 id="proof-h" className="h2">
            Check it
          </h2>
          <span className="small muted">What Brace quoted, what happened, and what ran on-chain</span>
        </div>
        <div className={h.proof}>
          <Link className={h.proofLink} href="/receipts" prefetch={false}>
            <strong>Receipts</strong>
            <span>The liq odds Brace published before each release, and the price path after it.</span>
          </Link>
          <Link className={h.proofLink} href="/calibration" prefetch={false}>
            <strong>Accuracy</strong>
            <span>Does 10% mean 10%? Every quoted level scored against whether it was touched.</span>
          </Link>
          <a className={h.proofLink} href="/docs/ONCHAIN.md">
            <strong>On-chain record</strong>
            <span>Every Brace transaction with its signature: Phoenix orders, transfers, World buys and the Timeout program on devnet.</span>
          </a>
          <a className={h.proofLink} href="/docs/TRADE.md">
            <strong>How each play is priced</strong>
            <span>Timeout, Shield, Hedge and Floor: the maths, the legs and what each one signs.</span>
          </a>
          <a className={h.proofLink} href="/docs/TIMEOUT.md">
            <strong>The Timeout program</strong>
            <span>The sign-once Solana program behind Timeout, its bounds and its devnet and mainnet-fork tests.</span>
          </a>
          <a className={h.proofLink} href="/docs/HEDGE.md">
            <strong>This section, for agents</strong>
            <span>What the calculator computes, its URL parameters and how it was tested.</span>
          </a>
        </div>
      </section>
    </div>
  );
}

const HEDGE_STEPS: [string, string][] = [
  ["Your position.", "A leveraged Phoenix perp you want to keep at full size through the release."],
  ["The risk.", "Brace models the odds the release liquidates it, and the loss a 3σ move would cause."],
  ["The hedge.", "Buy the World contract that pays if the release goes against you, sized to that loss."],
  ["The outcome.", "Against you: the payout offsets the loss. Your way: you keep the gain, less the premium."],
];

const NEUTRALIZE_STEPS: [string, string][] = [
  ["Your position.", "A leveraged Phoenix perp whose liquidation price a release could reach."],
  ["The risk.", "Brace models the odds the release liquidates it, against a quiet hour."],
  ["The action.", "Cut leverage, go flat, or add margin a few minutes before the print, signed in your wallet."],
  ["The outcome.", "The odds fall before the print; when the window closes, a one-tap restore puts the size back."],
];

const COMPARE: [string, string, string][] = [
  ["Size through the print", "Full", "Smaller (Timeout), none (Go flat), or full with more margin (Shield)"],
  ["Liq odds on the perp", "Unchanged: the payout offsets the loss", "Lower before the print"],
  ["What it costs", "A premium on World, paid in USDC", "Phoenix taker fees and impact both ways (Timeout, Go flat); network fees only (Shield)"],
  ["If the release goes your way", "You keep the gain, less the premium", "You keep the gain on the size you held"],
  ["What you sign", "One World buy, now", "One Phoenix order or transfer before the print, one after"],
  ["Where it runs", "World (Solana)", "Phoenix (Solana)"],
];

async function Body({ tab, searchParams }: { tab: HedgeTab; searchParams: Search }) {
  const sp = await searchParams;
  const now = await requestNow();
  const q: StudioQuery = {};
  for (const k of ["sym", "side", "lev", "margin", "e", "m", "pos", "t", "a"] as const) {
    const v = sp[k];
    if (typeof v === "string") q[k] = v;
  }
  let data;
  try {
    data = await loadStudio(tab, q, now);
  } catch (e) {
    return (
      <section className={`card ${h.err}`} role="alert">
        <h2 className="h2">The calculator could not load</h2>
        <p className="small muted">{e instanceof Error ? e.message : "Phoenix did not answer."} Try again in a moment.</p>
        <Link className="btn btn-sm" href={tab === "hedge" ? "/hedge" : "/hedge/neutralize"}>
          Retry
        </Link>
      </section>
    );
  }
  // Everything the calculator's state starts from: Next keeps client state across a search-param
  // navigation, so a worked example on the same position must still open on its own method and target.
  const key = [
    data.seed.key,
    data.seed.event.id,
    data.sample ? `${data.sample.side}:${data.sample.leverage}:${data.sample.margin}` : `own:${data.mine?.address ?? ""}`,
    data.method,
    data.target ?? "",
  ].join(":");
  // The cross-market read streams in after the calculator: started now, read by the calculator's risk panel.
  const intel = loadIntel(data.seed.position.symbol, data.listed ? new Set(data.listed) : null);
  const studio = <Studio key={key} data={data} intel={intel} />;
  const ev = data.seed.event;
  return (
    <>
      {/* Brace AI's read of the release the calculator is on, against the visitor's own book: always this slot. */}
      <BraceBrief subject={`event:${ev.id}`} context={{ kind: "event", id: ev.id }} label={ev.title} prompt={`Should I hedge or neutralize my positions through ${ev.title}?`} />
      <YourPositions data={data} tab={tab}>
        {data.sample ? null : studio}
      </YourPositions>
      <SampleSection data={data} examples={data.examples.length ? <Examples tab={tab} examples={data.examples} /> : null}>
        {data.sample ? studio : null}
      </SampleSection>
    </>
  );
}

function Examples({ tab, examples }: { tab: HedgeTab; examples: Example[] }) {
  return (
    <section aria-labelledby="ex-h">
      <div className={h.sectionHead}>
        <h2 id="ex-h" className="h2">
          Worked examples
        </h2>
        <span className="small muted">Sample positions on live markets, through the next matching release. Each opens in the calculator.</span>
      </div>
      <div className={h.examples}>
        {examples.map((x) => (
          <Link key={x.key} className={h.example} href={x.href} scroll prefetch={false} data-testid="hedge-example">
            <span className={h.exKind}>{methodInfo(x.method).name}</span>
            <strong className={h.exTitle}>{x.title}</strong>
            <span className={h.exLine}>{x.line}</span>
            <span className={h.exOdds}>
              Liq odds through {x.eventShort} <b className="num">{fmtProb(x.oddsNow)}</b>
              {x.oddsAfter !== null ? (
                <>
                  → <b className="num">{fmtProb(x.oddsAfter)}</b>
                </>
              ) : tab === "hedge" ? (
                <span className="faint">unchanged; the payout covers the loss</span>
              ) : null}
              <span className={h.exGo}>Open ›</span>
            </span>
          </Link>
        ))}
      </div>
      <p className="tiny faint" style={{ marginTop: 8 }}>
        Liq odds are Brace&apos;s model, the same engine as every other page; World quotes in the calculator are live prices.
      </p>
    </section>
  );
}
