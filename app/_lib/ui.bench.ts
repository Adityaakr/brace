import { createElement as h } from "react";
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { measure, report } from "@/lib/perf/bench";
import { MACRO_EVENTS } from "@/lib/events";
import type { RawMarket, RawTraderState } from "@/lib/phoenix/api";
import { parseMarkets } from "@/lib/phoenix/markets";
import { parseTraderState } from "@/lib/phoenix/trader";
import marketsJson from "@/lib/phoenix/__fixtures__/markets.json";
import crossJson from "@/lib/phoenix/__fixtures__/state-J7cQ.json";
import { PositionCard } from "../_components/Position";
import { ScenarioTable } from "../_components/ScenarioTable";
import { Slate } from "../_components/Slate";
import { buildWalletView } from "./adapt";
import { fmtDateNumEt, fmtDayEt, fmtDowEt, fmtEt, fmtIst, fmtMonEt } from "./format";

/** The formatting a slate row does: six zoned date strings. */
function rowDates(iso: string) {
  return [fmtDowEt(iso), fmtDateNumEt(iso), fmtMonEt(iso), fmtEt(iso), fmtIst(iso), fmtDayEt(iso)].join();
}

/** Baseline: what the first version did, a fresh Intl.DateTimeFormat per call. */
function rowDatesUncached(iso: string) {
  const f = (timeZone: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone, ...o }).format(new Date(iso));
  const et = "America/New_York";
  return [
    f(et, { weekday: "short" }),
    f(et, { day: "numeric" }),
    f(et, { month: "short" }),
    f(et, { hour: "numeric", minute: "2-digit" }),
    f("Asia/Kolkata", { hour: "numeric", minute: "2-digit" }),
    f(et, { weekday: "short", month: "short", day: "numeric" }),
  ].join();
}

it("UI render benchmarks", () => {
  const markets = parseMarkets(marketsJson as unknown as RawMarket[]);
  const account = parseTraderState(crossJson as unknown as RawTraderState, markets);
  const events = MACRO_EVENTS.slice(1);
  const view = buildWalletView(account, events, { source: "phoenix" });
  const sel = view.exposures[0]!;
  const now = Date.UTC(2026, 11, 3, 14);
  const iso = sel.event.at;

  const walletBody = () =>
    renderToString(
      h("div", null, [
        h(Slate, { key: "s", events: view.exposures.map((x) => x.event), exposures: view.exposures, now, hrefFor: (e: { slug: string }) => `/x/${e.slug}` }),
        ...view.wallet.positions.map((p) =>
          h(PositionCard, { key: p.id, p, event: sel.event, odds: sel.odds.find((o) => o.market === p.market && o.side === p.side) }),
        ),
        ...view.wallet.positions.map((p) => h(ScenarioTable, { key: `t${p.id}`, position: p, event: sel.event })),
      ]),
    );
  const html = walletBody();

  const results = [
    measure("slate row dates, new Intl.DateTimeFormat per call (baseline)", () => rowDatesUncached(iso), { calls: 2000 }),
    measure("slate row dates, cached formatters (shipped)", () => rowDates(iso), { calls: 2000 }),
    measure(`buildWalletView, ${account.positions.length} positions x ${events.length} events`, () => buildWalletView(account, events, { source: "phoenix" }), { calls: 300 }),
    measure(`renderToString wallet body (slate + ${account.positions.length} cards + tables, ${(html.length / 1024).toFixed(0)} KB HTML)`, walletBody, { calls: 100 }),
  ];
  console.log("\n" + report(results));
  expect(results[1]!.p50Ms).toBeLessThan(results[0]!.p50Ms);
});
