/**
 * The pieces every event surface shares (the calendar's featured event and
 * row details, the event cards above the markets list, the event page):
 * the crowd with its 24 h move and week sparkline, forecasters against the
 * last print, how the same release moved the majors before, the perps it
 * moves priced at a leverage, real open interest riding into it, and the
 * one-sentence read. Server components: no JavaScript ships for any of them.
 */
import Link from "next/link";
import { SOURCE_LABEL } from "@/lib/crowd";
import type { ConsensusRead, CrowdRead, HistoryRead, Lev, PerpLine, VenueRead } from "../../_lib/eventinsight";
import { levLabel, pickOdds } from "../../_lib/eventinsight";
import { SourceBadge } from "../SourceBadge";
import { band, cssPct, fmtAgo, fmtLev, fmtPct, fmtProb, fmtUsdCompact, plural } from "../../_lib/format";
import { tradeHref } from "../../_lib/links";
import { MarketLogo } from "../markets/MarketLogo";
import s from "./parts.module.css";

const pct = (x: number) => fmtPct(x, x < 0.01 ? 2 : 1);

/** A probability line over the week, auto-scaled with at least a 10-point range so a flat 97% reads flat. */
export function Spark({ values, w = 112, h = 28, label }: { values: number[]; w?: number; h?: number; label: string }) {
  if (values.length < 2) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const range = Math.max(hi - lo, 0.1);
  const y0 = (hi + lo) / 2 - range / 2;
  const x = (i: number) => Math.round((i / (values.length - 1)) * (w - 4) * 10) / 10;
  const y = (v: number) => Math.round((h - 3 - ((v - y0) / range) * (h - 6)) * 10) / 10;
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i)} ${y(v)}`).join("");
  const last = values.at(-1)!;
  return (
    <svg className={s.spark} width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
      <path d={d} />
      <circle cx={x(values.length - 1)} cy={y(last)} r="2.5" />
    </svg>
  );
}

/** "▲ 2.1 pts" over the last day; nothing under a tenth of a point. */
export function Delta({ d, unit = "pts" }: { d: number | null; unit?: string }) {
  if (d === null) return <span className={s.flat}>no 24 h history</span>;
  if (Math.abs(d) < 0.001) return <span className={s.flat}>flat 24 h</span>;
  const up = d > 0;
  return (
    <span className={s.delta} data-dir={up ? "up" : "down"} title="Change in the leader's odds over the last 24 hours">
      {up ? "▲" : "▼"} {(Math.abs(d) * 100).toFixed(1)} {unit}
    </span>
  );
}

/** The crowd's leader, its probability, the day's move and the week's line. */
export function CrowdMini({ c, spark = true }: { c: CrowdRead; spark?: boolean }) {
  const lead = c.lead;
  // A bare "Yes" or "3.7%" needs its question to read.
  const label = c.shape === "binary" ? `${c.question}: ${lead.label}` : c.shape === "buckets" ? `Most likely ${lead.label}` : lead.label;
  return (
    <div className={s.crowd}>
      <span className={s.lbl}>
        Crowd · <SourceBadge source={c.source} label={SOURCE_LABEL[c.source]} />
        {c.stale ? (
          <span className="tag" data-tone="watch">
            stale
          </span>
        ) : null}
      </span>
      <span className={s.lead}>
        <span className={s.leadLabel} title={label}>
          {label}
        </span>
        <b className="num">{fmtProb(lead.prob)}</b>
      </span>
      <span className={s.crowdFoot}>
        <Delta d={c.change24h} />
        {spark && c.spark ? <Spark values={c.spark} label={`${lead.label}: the last 7 days`} /> : null}
      </span>
    </div>
  );
}

/** The crowd's top outcomes as bars, with the question and the source link. */
export function CrowdOutcomes({ c, trend = false }: { c: CrowdRead; trend?: boolean }) {
  return (
    <div className={s.outs}>
      <p className={s.q}>
        {c.question}{" "}
        <a href={c.url} target="_blank" rel="noreferrer" className="link tiny">
          <SourceBadge source={c.source} label={SOURCE_LABEL[c.source]} /> ↗
        </a>
      </p>
      <ul>
        {c.top.map((o) => (
          <li key={o.label}>
            <span className={s.outLabel}>{o.label}</span>
            <span className={s.outBar} aria-hidden="true">
              <span className="fill" style={{ width: cssPct(Math.max(0.02, o.prob)) }} />
            </span>
            <b className="num">{fmtProb(o.prob)}</b>
          </li>
        ))}
      </ul>
      {trend ? (
        <span className={s.crowdFoot}>
          <span className="tiny faint">
            {c.shape === "binary" ? c.lead.label : "Leader"}, 24 h <Delta d={c.change24h} />
          </span>
          {c.spark ? <Spark values={c.spark} label={`${c.lead.label}: the last 7 days`} /> : null}
        </span>
      ) : null}
      {c.volumeUsd ? <p className="tiny faint">{fmtUsdCompact(c.volumeUsd)} traded · read-only odds</p> : null}
    </div>
  );
}

/** Forecasters' consensus against the last print. */
export function Forecast({ cons }: { cons: ConsensusRead }) {
  return (
    <dl className={s.fc}>
      <div>
        <dt>Prior</dt>
        <dd className="num">{cons.prior ?? "—"}</dd>
      </div>
      <div>
        <dt>Consensus</dt>
        <dd className="num">
          {cons.consensus ?? "—"}
          {cons.dir && cons.dir !== "flat" ? (
            <span className={s.dir} data-dir={cons.dir} title={`Consensus is ${cons.dir === "up" ? "above" : "below"} the prior print`}>
              {cons.dir === "up" ? "▲" : "▼"}
            </span>
          ) : null}
        </dd>
      </div>
    </dl>
  );
}

/**
 * How the same release moved BTC, ETH and SOL before: median and worst hour
 * swing, against a quiet hour, and the last eight releases as bars (green
 * closed up, red closed down). `assets` limits the rows (one for a card).
 */
export function History({ h, assets = 3, bars = true }: { h: HistoryRead | null; assets?: number; bars?: boolean }) {
  if (!h) {
    return (
      <div className={s.hist}>
        <span className={s.lbl}>After past releases</span>
        <p className={s.none}>Not enough history. Brace has measured past reactions for CPI, jobs, PPI, PCE and Fed decisions only.</p>
      </div>
    );
  }
  const rows = h.assets.slice(0, assets);
  const scale = Math.max(...rows.flatMap((a) => a.last.map((p) => p.swing)), 0.001);
  return (
    <div className={s.hist}>
      <span className={s.lbl} title={`${h.source}: Binance spot prices, not Phoenix marks`}>
        After the last {rows[0]!.n} {h.noun}
      </span>
      <ul className={s.histRows}>
        {rows.map((a) => (
          <li key={a.asset}>
            <b>{a.asset}</b>
            <span className="num" title="Median largest move either way in the hour after a release">
              {pct(a.median)} <span className={s.dim}>typical</span>
            </span>
            <span className="num" title="Largest hour swing across these releases">
              {pct(a.max)} <span className={s.dim}>worst</span>
            </span>
            {bars ? (
              <span className={s.bars} role="img" aria-label={`${a.asset}, last ${a.last.length} releases: ${a.last.map((p) => `${p.up ? "+" : "−"}${pct(p.swing)}`).join(", ")}`}>
                {a.last.map((p) => (
                  <i key={p.at} data-up={p.up ? "" : undefined} style={{ height: cssPct(Math.max(0.08, p.swing / scale)) }} />
                ))}
              </span>
            ) : (
              <span className="num tiny faint">{a.ratio.toFixed(1)}× quiet</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The perps it moves at a leverage: typical move and worst-side liq odds, each opening its terminal. */
export function PerpRows({ perps, lev, limit = 4, oi = true }: { perps: PerpLine[]; lev: Lev; limit?: number; oi?: boolean }) {
  if (!perps.length) return <p className={s.none}>No Phoenix market is priced off it.</p>;
  return (
    <ul className={s.perps} data-nooi={oi ? undefined : ""}>
      {perps.slice(0, limit).map((p) => {
        const o = pickOdds(p.ladder, lev);
        const capped = o && lev !== "max" && o.leverage < lev;
        return (
          <li key={p.symbol}>
            <Link href={tradeHref(p.symbol)} prefetch={false} className={s.perp} title={`Trade ${p.symbol}`}>
              <MarketLogo symbol={p.symbol} uri={p.logoUri} color={p.color} size={18} />
              <b>{p.symbol}</b>
              <span className="num" title="Typical release move (1σ)">
                ±{pct(p.move)}
              </span>
              {o ? (
                <span className={`num ${s.odds}`} data-band={band(o.worst)} title={`Isolated liq odds through the window at ${fmtLev(o.leverage)}, worst side`}>
                  {fmtProb(o.worst)}
                  {capped || lev === "max" ? <span className={s.dim}> {fmtLev(o.leverage)}</span> : null}
                </span>
              ) : (
                <span className={`num ${s.dim}`}>—</span>
              )}
              {oi ? <span className={`num ${s.oi}`}>{fmtUsdCompact(p.oiUsd)}</span> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Real Phoenix open interest riding into it (the venue scan), and where the modeled liquidations sit. */
export function Venue({ v, now }: { v: VenueRead; now: number }) {
  const x = v.expectedLiqUsdQuiet > 0 ? v.expectedLiqUsd / v.expectedLiqUsdQuiet : null;
  return (
    <div className={s.venue}>
      <span className={s.lbl}>
        <SourceBadge source="phoenix" label="Phoenix" /> positions riding in · scanned {fmtAgo(new Date(v.at).toISOString(), now)}
      </span>
      <dl>
        <div>
          <dt>Open interest</dt>
          <dd className="num">{fmtUsdCompact(v.oiUsd)}</dd>
          <dd className="tiny faint">{plural(v.positions, "position")}</dd>
        </div>
        <div>
          <dt>At risk</dt>
          <dd className="num" data-band-text={v.atRiskUsd > 0 ? "danger" : "calm"}>
            {v.atRiskUsd > 0 ? fmtUsdCompact(v.atRiskUsd) : "None"}
          </dd>
          <dd className="tiny faint">≥{fmtPct(v.threshold, 0)} liq odds</dd>
        </div>
        <div>
          <dt>Modeled liq</dt>
          <dd className="num">{fmtUsdCompact(v.expectedLiqUsd)}</dd>
          <dd className="tiny faint">{x && x >= 1.15 ? `${x >= 10 ? Math.round(x) : x.toFixed(1)}× a quiet window` : `vs ${fmtUsdCompact(v.expectedLiqUsdQuiet)} quiet`}</dd>
        </div>
      </dl>
      {v.top.length ? (
        <p className="tiny faint">
          Most of it in{" "}
          {v.top.map((t, i) => (
            <span key={t.symbol}>
              {i ? ", " : ""}
              <b className={s.sym}>{t.symbol}</b> {fmtUsdCompact(t.expectedLiqUsd)}
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}

/** The one-sentence read, derived from the numbers on screen. */
export function Meaning({ text, lev }: { text: string; lev?: Lev }) {
  return (
    <p className={s.meaning}>
      <span className={s.lbl}>What this means{lev ? ` at ${levLabel(lev)}` : ""}</span>
      {text}
    </p>
  );
}
