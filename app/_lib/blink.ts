/**
 * A wallet's liq odds, as one list of lines: the shape the embed card and the
 * Solana Action (Blink) both render. Pure: app/_lib/walletOdds.ts does the
 * reads.
 *
 * Every Phoenix number is the position cards' own: lib/terminal/risk
 * oddsByEvent with hold-through on, through the next release that moves the
 * market, at config vol. The headline is the hold (from now to the end of the
 * release window), then the window alone, then a quiet day. Jupiter Perps
 * lines come from lib/venues/odds (the same engine, measured to Jupiter's own
 * liquidation price) and are read-only.
 *
 * The suggested cut is the Neutralize ticket's default target: half the
 * leverage, at most 5x, at least 1x.
 */
import { worldEventFor } from "@/lib/world/events";
import { holdFor, oddsByEvent, type RiskEvent } from "@/lib/terminal/risk";
import { positionKey } from "@/lib/trade/seed";
import type { Account, AssetClass, Position, Side } from "@/lib/types";
import type { PricedPosition } from "@/lib/venues/odds";
import { fmtDayEt, fmtEt, fmtLev, fmtProb, shortAddr } from "./format";

export interface OddsLine {
  venue: "phoenix" | "jupiter-perps";
  /** Phoenix route key (`SYMBOL-subaccount`); null off Phoenix. */
  key: string | null;
  symbol: string;
  side: Side;
  leverage: number;
  notional: number;
  event: { id: string; short: string; title: string; releaseAt: number } | null;
  /** From now through the end of the event's window. Null when nothing to price. */
  hold: number | null;
  /** The release window alone. */
  window: number | null;
  quiet: number | null;
  liqPrice: number | null;
  /** The Neutralize default cut, Phoenix only; null when already at or under it. */
  cut: { leverage: number; size: number; hold: number } | null;
}

export interface WalletOdds {
  /** The address asked about (a wallet, or a trader account Phoenix resolved to its owner). */
  address: string;
  /** The Phoenix authority that signs for these positions; null when Phoenix had no answer. */
  owner: string | null;
  asOf: number;
  /** "down": Phoenix did not answer; "none": no Phoenix account. */
  phoenix: "ok" | "none" | "down";
  lines: OddsLine[];
}

/** The Neutralize ticket's default target leverage. */
export function defaultTarget(leverage: number): number {
  return Math.max(1, Math.min(5, Math.floor(leverage / 2) || 1));
}

/** The position after cutting to `target` leverage, collateral unchanged (fees aside). */
export function cutTo(p: Position, target: number): { position: Position; size: number } | null {
  if (!(p.leverage > target) || !(target > 0)) return null;
  const keep = target / p.leverage;
  return { position: { ...p, size: p.size * keep, notional: p.notional * keep, leverage: target }, size: p.size * (1 - keep) };
}

/** One Phoenix position through the next release that moves it, with the cut to `target` (default: the Neutralize default). */
export function phoenixLine(p: Position, events: readonly RiskEvent[], classOf: (symbol: string) => AssetClass, now: number, target = defaultTarget(p.leverage)): OddsLine {
  const cls = classOf(p.symbol);
  const o = oddsByEvent(p, cls, events, now, 1, {}, true)[0];
  const c = o ? cutTo(p, target) : null;
  return {
    venue: "phoenix",
    key: positionKey(p),
    symbol: p.symbol,
    side: p.side,
    leverage: p.leverage,
    notional: p.notional,
    event: o ? { id: o.event.id, short: o.event.short, title: o.event.title, releaseAt: o.event.releaseAt } : null,
    hold: o ? (o.holdThrough ?? o.withEvent) : null,
    window: o ? o.withEvent : null,
    quiet: o ? o.quiet : null,
    liqPrice: o && Number.isFinite(o.liquidationPrice) ? o.liquidationPrice : null,
    cut: o && c ? { leverage: target, size: c.size, hold: holdFor(c.position, cls, events, o.event, now).touch } : null,
  };
}

/** Phoenix lines through the next release that moves each market, worst hold first. */
export function phoenixLines(account: Pick<Account, "positions">, events: readonly RiskEvent[], classOf: (symbol: string) => AssetClass, now: number): OddsLine[] {
  return account.positions.map((p) => phoenixLine(p, events, classOf, now)).sort(byHold);
}

/** Jupiter Perps lines from lib/venues/odds, read-only. */
export function venueLines(book: PricedPosition[]): OddsLine[] {
  return book.map(({ position: p, event, odds }) => ({
    venue: "jupiter-perps" as const,
    key: null,
    symbol: p.symbol,
    side: p.side,
    leverage: p.leverage,
    notional: p.sizeUsd,
    event: event && odds?.moved ? { ...event } : null,
    hold: odds?.moved ? odds.hold : null,
    window: odds?.moved ? odds.withEvent : null,
    quiet: odds ? odds.quiet : null,
    liqPrice: p.liq,
    cut: null,
  }));
}

/** Next has already decoded route params; a second decode of a lone "%" throws. */
export function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function byHold(a: OddsLine, b: OddsLine): number {
  return (b.hold ?? -1) - (a.hold ?? -1);
}

const when = (ms: number) => {
  const iso = new Date(ms).toISOString();
  return `${fmtDayEt(iso)} ${fmtEt(iso)}`;
};
const name = (l: OddsLine) => `${l.symbol} ${fmtLev(l.leverage)} ${l.side}${l.venue === "jupiter-perps" ? " (Jupiter)" : ""}`;

/**
 * One sentence per line, for text surfaces (the Blink's description). The
 * first says what the number is; the rest are short, and drop the date when
 * it is the same release.
 */
export function lineText(l: OddsLine, prev?: OddsLine): string {
  if (l.hold === null || !l.event) return `${name(l)}: no scheduled release moves it soon.`;
  if (prev?.event?.id === l.event.id) return `${name(l)}: ${fmtProb(l.hold)} (window ${fmtProb(l.window ?? 0)}).`;
  return `${name(l)}: ${fmtProb(l.hold)} to touch liquidation from now through the ${l.event.short} (${when(l.event.releaseAt)}). The window alone ${fmtProb(l.window ?? 0)}, a quiet day ${fmtProb(l.quiet ?? 0)}.`;
}

/* ---------- Solana Action (Blink) ---------- */

/** Solana mainnet, as Actions name chains. */
export const SOLANA_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";

/** The headers every Actions response carries (spec: CORS for any client, version and chain). */
export const ACTION_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,PUT,OPTIONS",
  "access-control-allow-headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids",
  "access-control-expose-headers": "X-Action-Version, X-Blockchain-Ids",
  "x-action-version": "2.4",
  "x-blockchain-ids": SOLANA_MAINNET,
};

export type LinkedAction = { type: "transaction" | "post" | "external-link"; label: string; href: string };
export interface ActionCard {
  type: "action" | "completed";
  icon: string;
  title: string;
  description: string;
  label: string;
  disabled?: boolean;
  links?: { actions: LinkedAction[] };
  error?: { message: string };
}

const NOT_ADVICE = "Modeled odds, not advice. You sign every order; Brace never holds funds.";

export function iconUrl(base: string, wallet?: string): string {
  return `${base}/api/actions/odds/image${wallet ? `?wallet=${encodeURIComponent(wallet)}` : ""}`;
}

/** The card before the wallet is known: one button that reads the signer's book. */
export function introAction(base: string): ActionCard {
  return {
    type: "action",
    icon: iconUrl(base),
    title: "Your liq odds through the next release",
    description: `Brace reads your Phoenix perps and quotes the odds the next scheduled release (the Fed, CPI, jobs) liquidates each one, from now through its window. Then cut or hedge in one tap. ${NOT_ADVICE}`,
    label: "Check my liq odds",
    links: { actions: [{ type: "post", label: "Check my liq odds", href: `${base}/api/actions/odds?do=check` }] },
  };
}

/**
 * A wallet's card: its worst position up top, a cut, a World hedge when the
 * release has one, and the full page. A card fetched by URL may be someone
 * else's (a shared /w/<wallet> link), so it also offers "My liq odds", and its
 * cut names the wallet it is for: the server refuses it from any other signer.
 * `owner: true` is the signer's own card (the answer to "Check my liq odds").
 */
export function walletAction(base: string, w: WalletOdds, opts: { owner?: boolean } = {}): ActionCard {
  const page = `${base}/w/${encodeURIComponent(w.address)}`;
  const icon = iconUrl(base, w.address);
  if (w.phoenix === "down" && !w.lines.length) {
    return { type: "action", icon, title: "Phoenix didn't answer", description: "Brace couldn't read this wallet's Phoenix account just now. Your positions are unaffected; try again in a few seconds.", label: "Unavailable", disabled: true, error: { message: "Phoenix didn't answer in time." } };
  }
  const down = w.phoenix === "down" ? "Phoenix didn't answer just now, so only Jupiter positions are shown. " : "";
  // A card fetched by URL may be someone else's: always let the viewer price their own book.
  const mine: LinkedAction[] = opts.owner ? [] : [{ type: "post", label: "My liq odds", href: `${base}/api/actions/odds?do=check` }];
  const priced = w.lines.filter((l) => l.hold !== null);
  if (!priced.length) {
    return {
      type: "action",
      icon,
      title: w.lines.length ? "No scheduled release moves these positions soon" : "No open perps to price",
      description: w.lines.length
        ? `${down}${w.lines.map((l) => lineText(l)).join(" ")} ${NOT_ADVICE}`
        : "Brace prices Phoenix perps through every scheduled release, and reads Jupiter Perps. This wallet holds neither right now.",
      label: "Open Brace",
      links: { actions: [{ type: "external-link", label: "Open Brace", href: page }, ...mine] },
    };
  }
  const top = priced[0];
  const ev = top.event!;
  const cut = w.owner ? (w.lines.find((l) => l.venue === "phoenix" && l.cut && l.event?.id === ev.id) ?? w.lines.find((l) => l.cut)) : undefined;
  const actions: LinkedAction[] = [];
  if (cut?.cut && cut.key && w.owner) {
    actions.push({
      type: "transaction",
      label: `Cut ${cut.symbol} to ${cut.cut.leverage}x`,
      href: `${base}/api/actions/odds?do=reduce&key=${encodeURIComponent(cut.key)}&lev=${cut.cut.leverage}&w=${encodeURIComponent(w.owner)}`,
    });
  }
  const hedge = w.lines.find((l) => l.venue === "phoenix" && l.key && l.event && worldEventFor(l.event.id));
  if (hedge?.key && hedge.event) {
    actions.push({ type: "external-link", label: `Hedge the ${hedge.event.short} on World`, href: `${page}/n/${encodeURIComponent(hedge.key)}?e=${encodeURIComponent(hedge.event.id)}&play=hedge` });
  }
  actions.push({ type: "external-link", label: "Every release", href: `${page}?tab=risk` }, ...mine);
  const cutLine = cut?.cut ? ` Cut ${cut.symbol} to ${cut.cut.leverage}x and its odds fall to ${fmtProb(cut.cut.hold)} (before fees): a reduce-only Phoenix order, for ${shortAddr(w.owner!)} only.` : "";
  return {
    type: "action",
    icon,
    title: `${fmtProb(top.hold!)} liq odds for ${name(top)} through the ${ev.short}`,
    description: `${down}${priced
      .slice(0, 3)
      .map((l, i, a) => lineText(l, a[i - 1]))
      .join(" ")}${cutLine} ${NOT_ADVICE}`,
    label: actions[0].label,
    links: { actions },
  };
}

/** Shown after the cut lands. */
export function cutDoneAction(base: string, wallet: string, line: OddsLine): ActionCard {
  return {
    type: "completed",
    icon: iconUrl(base, wallet),
    title: `${line.symbol} cut to ${line.cut?.leverage ?? ""}x`,
    description: `Through the ${line.event?.short ?? "release"} its modeled liq odds now read ${fmtProb(line.cut?.hold ?? 0)}. Put the size back after the window from ${base}/w/${wallet}.`,
    label: "Done",
  };
}

/** /actions.json: Brace's Actions, and its wallet pages unfurl as Blinks. */
export const ACTIONS_JSON = {
  rules: [
    { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" },
    { pathPattern: "/w/*", apiPath: "/api/actions/odds/w/*" },
  ],
};
