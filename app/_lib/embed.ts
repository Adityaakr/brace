/**
 * The embeddable liq-odds card (/embed/<wallet>): one self-contained HTML
 * document a wallet's perps tab can iframe. No script, no web font, no
 * images to fetch: inline CSS and text, a few KB, so it paints in the first
 * round trip. The numbers are the position cards' own (app/_lib/blink.ts).
 */
import { band, fmtDayEt, fmtEt, fmtLev, fmtPrice, fmtProb, fmtUsdCompact, shortAddr } from "./format";
import type { OddsLine, WalletOdds } from "./blink";

export type EmbedTheme = "dark" | "light";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const PALETTE: Record<EmbedTheme, Record<string, string>> = {
  // The site's two themes (app/globals.css), flattened to literals: the card is a standalone document.
  dark: { bg: "#0d0c10", surface: "#16151a", line: "#2a2930", text: "#ffffff", text2: "#a8a8a9", text3: "#868688", accent: "#c39dff", up: "#58cf6e", down: "#ff6b6b", calm: "#58cf6e", watch: "#eb9f2d", danger: "#ff8b73", critical: "#ff5b61" },
  light: { bg: "#ffffff", surface: "#f1f0f6", line: "#e4e2ec", text: "#15131c", text2: "#5b5a60", text3: "#6c6b72", accent: "#7a2fe0", up: "#137a3a", down: "#c42a36", calm: "#137a3a", watch: "#9a5600", danger: "#b93d0b", critical: "#b91c28" },
};

function row(l: OddsLine): string {
  const when = l.event ? `${fmtDayEt(new Date(l.event.releaseAt).toISOString())} ${fmtEt(new Date(l.event.releaseAt).toISOString())}` : "";
  const b = l.hold === null ? "calm" : band(l.hold);
  return `<li>
<div class="who"><b>${esc(l.symbol)}</b> <span class="side ${l.side}">${l.side}</span> <span class="num t3">${esc(fmtLev(l.leverage))} · ${esc(fmtUsdCompact(l.notional))}</span>${l.venue === "jupiter-perps" ? ' <span class="tag">Jupiter</span>' : ""}</div>
<div class="odds"><span class="num big b-${b}">${l.hold === null ? "—" : esc(fmtProb(l.hold))}</span></div>
<div class="why t2">${
    l.hold === null || !l.event
      ? "No scheduled release moves it soon."
      : `through the ${esc(l.event.short)} · ${esc(when)}<br><span class="t3">window ${esc(fmtProb(l.window ?? 0))} · quiet day ${esc(fmtProb(l.quiet ?? 0))}${l.liqPrice !== null ? ` · liq ${esc(fmtPrice(l.liqPrice))}` : ""}</span>`
  }</div>
</li>`;
}

/** The whole document. `base` is the site origin the links go to. */
export function embedHtml(w: WalletOdds, base: string, opts: { theme?: EmbedTheme; max?: number } = {}): string {
  const c = PALETTE[opts.theme ?? "dark"];
  const page = `${base}/w/${encodeURIComponent(w.address)}`;
  const lines = w.lines.slice(0, opts.max ?? 4);
  const more = w.lines.length - lines.length;
  const body =
    w.phoenix === "down" && !w.lines.length
      ? `<p class="empty t2">Phoenix didn't answer just now. Positions are unaffected; this card refreshes in a minute.</p>`
      : !w.lines.length
        ? `<p class="empty t2">No open Phoenix or Jupiter perps on this wallet.</p>`
        : `${w.phoenix === "down" ? `<p class="t3 more">Phoenix didn't answer just now; showing Jupiter only.</p>` : ""}<ul>${lines.map(row).join("")}</ul>${more > 0 ? `<p class="t3 more">+${more} more on Brace</p>` : ""}`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><meta http-equiv="refresh" content="120">
<title>Liq odds · ${esc(shortAddr(w.address))} · Brace</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:${c.bg};color:${c.text};font:14px/1.35 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
.card{padding:14px 16px 12px;max-width:560px}
header{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:8px}
.brand{font-weight:650;letter-spacing:-.01em}.brand i{font-style:normal;color:${c.text3};font-weight:500}
.kicker{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${c.text3}}
ul{list-style:none}
li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;padding:9px 0;border-top:1px solid ${c.line}}
li:first-child{border-top:0}
.who{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.odds{grid-row:span 2;align-self:center;text-align:right}
.why{font-size:12px;grid-column:1}
.num{font-variant-numeric:tabular-nums}
.big{font-size:22px;font-weight:650;letter-spacing:-.02em}
.side{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em}.side.long{color:${c.up}}.side.short{color:${c.down}}
.tag{font-size:10px;border:1px solid ${c.line};border-radius:4px;padding:0 4px;color:${c.text2}}
.t2{color:${c.text2}}.t3{color:${c.text3}}
.b-calm{color:${c.calm}}.b-watch{color:${c.watch}}.b-danger{color:${c.danger}}.b-critical{color:${c.critical}}
.empty{padding:10px 0}.more{font-size:12px;padding-top:4px}
footer{display:flex;justify-content:space-between;gap:8px;margin-top:8px;padding-top:8px;border-top:1px solid ${c.line};font-size:11px;color:${c.text3}}
a{color:${c.accent};text-decoration:none;white-space:nowrap}a:hover{text-decoration:underline}
</style></head>
<body><main class="card">
<header><span class="brand">Brace <i>Markets</i></span><span class="kicker">Liq odds · ${esc(shortAddr(w.address))}</span></header>
${body}
<footer><span>Modeled odds from now through each release. Not advice.</span><a href="${esc(page)}" target="_blank" rel="noopener">Open in Brace ↗</a></footer>
</main></body></html>`;
}
