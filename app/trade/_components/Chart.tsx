"use client";

import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type Logical,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  barFromFrame,
  barsFromApi,
  CHART_TFS,
  DEFAULT_TF,
  FIT_AHEAD_BARS,
  FIT_HISTORY,
  fitRange,
  futureTimes,
  localSec,
  localTimes,
  logicalOf,
  TF_SEC,
  tfReaching,
  type Bar,
  type ChartTf,
} from "@/lib/terminal/candles";
import { feed } from "@/lib/terminal/feed";
import { px, relTime } from "@/lib/terminal/format";
import { ticketPreview } from "@/lib/terminal/preview";
import { eventsFor } from "@/lib/terminal/risk";
import { useSlice } from "@/lib/terminal/store";
import { barsFromRows } from "../_lib/wire";
import { onThemeChange } from "../../_lib/theme";
import { DARK_CHART, readChartPalette, withAlpha, type ChartPalette } from "./chartTheme";
import { useTerminal } from "./context";
import c from "./chart.module.css";
import { placeTags } from "./tagLayout";

/** The theme's chart colours; re-read on every theme change (volOf and the price lines use them). */
let PAL: ChartPalette = DARK_CHART;
const TF_KEY = "brace.chart.tf";
/** The band drawn around each release: the odds' window, 30 minutes before to 60 after. */
const BAND_BEFORE = 30 * 60;
const BAND_AFTER = 60 * 60;
/** Release tags: the first row's top (clear of the legend) and the step to a second row, in px. */
const TAG_TOP = 28;
const TAG_ROW = 22;
const SRC_KEY = "brace.chart.src";

type Source = "mark" | "last";

/**
 * Price chart: Phoenix candles (mark by default; last-trade on demand),
 * live from the candle channel, with every scheduled release that moves this
 * market drawn on the time axis (upcoming ones in the right margin) and the
 * trader's entry, liquidation, TP/SL and resting orders as price lines.
 */
export function Chart() {
  const { symbol, data, events, account, dp } = useTerminal();
  const host = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const legend = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  // Whitespace only: extends the time axis FUTURE_DAYS ahead so upcoming releases have coordinates.
  const padRef = useRef<ISeriesApi<"Line"> | null>(null);
  const fitRef = useRef<() => void>(() => undefined);
  const barsRef = useRef<Bar[]>([]);
  const seeded = useRef(false);
  const layoutRef = useRef<() => void>(() => undefined);
  const [tf, setTf] = useState<ChartTf>(() => readPref(TF_KEY, CHART_TFS, DEFAULT_TF));
  const [src, setSrc] = useState<Source>(() => readPref(SRC_KEY, ["mark", "last"] as Source[], "mark"));
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Bumped on a theme change, so the price lines redraw in the new colours.
  const [themeTick, setThemeTick] = useState(0);
  const srcRef = useRef<Source>(src);
  const status = useSlice(account.status);
  const preview = useSlice(ticketPreview);

  const marketEvents = useMemo(
    () => eventsFor(symbol, data.row.assetClass, events, data.now - 13 * 86_400_000, 45 * 86_400_000),
    [symbol, data.row.assetClass, events, data.now],
  );
  // The next release, and the last of the releases clustered with it (within 36 h, e.g. Fed then CPI):
  // the chart opens wide enough for the cluster when the candles stay readable, else for the first.
  const nextReleaseRef = useRef<{ first: number; last: number } | null>(null);
  useEffect(() => {
    const ahead = marketEvents.filter((e) => e.releaseAt > Date.now()).map((e) => e.releaseAt);
    if (!ahead.length) {
      nextReleaseRef.current = null;
      return;
    }
    let last = ahead[0]!;
    for (const t of ahead.slice(1)) if (t - last <= 36 * 3_600_000) last = t;
    nextReleaseRef.current = { first: ahead[0]!, last };
  }, [marketEvents]);

  // Create the chart once per market.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const font = getComputedStyle(el).fontFamily;
    PAL = readChartPalette();
    const themed = themeOptions(PAL);
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: PAL.text,
        fontFamily: font,
        fontSize: 11,
        attributionLogo: true,
      },
      grid: themed.grid,
      crosshair: { mode: CrosshairMode.Normal, ...themed.crosshair },
      rightPriceScale: { ...themed.rightPriceScale, scaleMargins: { top: 0.12, bottom: 0.2 } },
      timeScale: { ...themed.timeScale, rightOffset: 14, timeVisible: true, secondsVisible: false },
      localization: { priceFormatter: (p: number) => px(p, dp) },
      // A vertical swipe over the chart scrolls the page (the chart fills most of a phone screen);
      // a sideways drag still pans time, a pinch still zooms.
      handleScroll: { vertTouchDrag: false },
    });
    const candles = chart.addSeries(CandlestickSeries, {
      ...candleColors(PAL),
      borderVisible: false,
      priceFormat: { type: "price", precision: dp, minMove: 10 ** -dp },
    });
    const vol = chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    const pad = chart.addSeries(LineSeries, {
      lineVisible: false,
      pointMarkersVisible: false,
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    });
    chartRef.current = chart;
    candleRef.current = candles;
    volRef.current = vol;
    padRef.current = pad;

    chart.subscribeCrosshairMove((p) => {
      const lg = legend.current;
      if (!lg) return;
      const d = p.time !== undefined ? (p.seriesData.get(candles) as { open: number; high: number; low: number; close: number } | undefined) : undefined;
      const b = d ?? lastOHLC(barsRef.current, srcRef.current);
      if (!b) return;
      const chg = b.close / b.open - 1;
      lg.dataset.dir = chg >= 0 ? "up" : "down";
      lg.textContent = `O ${px(b.open, dp)}  H ${px(b.high, dp)}  L ${px(b.low, dp)}  C ${px(b.close, dp)}  ${chg >= 0 ? "+" : "−"}${Math.abs(chg * 100).toFixed(2)}%`;
    });
    const onRange = () => layoutRef.current();
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    const ro = new ResizeObserver(onRange);
    ro.observe(el);
    // Light or dark: recolour the canvas in place (no remount, the view and data stay).
    const offTheme = onThemeChange(() => {
      PAL = readChartPalette();
      const o = themeOptions(PAL);
      chart.applyOptions({ layout: { textColor: PAL.text }, grid: o.grid, crosshair: o.crosshair, rightPriceScale: o.rightPriceScale, timeScale: o.timeScale });
      candles.applyOptions(candleColors(PAL));
      vol.setData(barsRef.current.map((b) => volOf(b, srcRef.current)));
      setThemeTick((n) => n + 1);
    });
    return () => {
      offTheme();
      ro.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      volRef.current = null;
      padRef.current = null;
    };
  }, [symbol, dp]);

  // Switching mark/last redraws the bars already loaded.
  useEffect(() => {
    srcRef.current = src;
    const bars = barsRef.current;
    if (!bars.length) return;
    candleRef.current?.setData(bars.map((b) => toCandle(b, src)));
    volRef.current?.setData(bars.map((b) => volOf(b, src)));
  }, [src]);

  // Load bars for the timeframe, then stream the forming bar.
  useEffect(() => {
    let alive = true;
    const apply = (bars: Bar[], fit: boolean) => {
      const src = srcRef.current;
      barsRef.current = bars;
      candleRef.current?.setData(bars.map((b) => toCandle(b, src)));
      volRef.current?.setData(bars.map((b) => volOf(b, src)));
      const step = TF_SEC[tf];
      const lastT = bars[bars.length - 1]?.t ?? 0;
      if (lastT) {
        // Whitespace FUTURE_DAYS ahead on its own series: the candles keep streaming with update(),
        // and each new bar lands on a time the axis already has.
        const ahead = localTimes(futureTimes(lastT, step, Date.now() / 1000), localSec(lastT));
        padRef.current?.setData(ahead.map((t) => ({ time: t as UTCTimestamp })));
      }
      const fitNow = () => {
        const n = barsRef.current.length;
        const lt = barsRef.current[n - 1]?.t ?? 0;
        if (!n || !lt) return;
        const next = nextReleaseRef.current;
        const both = fitRange(n, lt, step, next ? next.last / 1000 + BAND_AFTER : null);
        const r = both.nextInView || !next ? both : fitRange(n, lt, step, next.first / 1000 + BAND_AFTER);
        chartRef.current?.timeScale().setVisibleLogicalRange({ from: r.from as Logical, to: r.to as Logical });
      };
      fitRef.current = fitNow;
      if (fit) fitNow();
      layoutRef.current();
      const lg = legend.current;
      const last = lastOHLC(bars, src);
      if (lg && last) lg.textContent = `O ${px(last.open, dp)}  H ${px(last.high, dp)}  L ${px(last.low, dp)}  C ${px(last.close, dp)}`;
    };

    /* eslint-disable react-hooks/set-state-in-effect -- loading flags for a fetch this effect starts */
    setErr(null);
    if (tf === DEFAULT_TF && data.candles.length && data.symbol === symbol && !seeded.current) {
      seeded.current = true;
      apply(barsFromRows(data.candles), true);
    } else {
      setLoading(true);
      fetch(`/api/v1/markets/${symbol}/candles?timeframe=${tf}&limit=600`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((j: { candles?: unknown }) => {
          if (alive) apply(barsFromApi(j.candles), true);
        })
        .catch(() => alive && setErr("Candles did not load; retrying on the next bar."))
        .finally(() => alive && setLoading(false));
    }
    /* eslint-enable react-hooks/set-state-in-effect */

    const off = feed().subscribe({ channel: "candles", symbol, timeframe: tf }, (m) => {
      const b = barFromFrame(m);
      if (!b) return;
      const bars = barsRef.current;
      const last = bars[bars.length - 1];
      if (last && b.t < last.t) return;
      if (last && b.t === last.t) bars[bars.length - 1] = b;
      else {
        bars.push(b);
        if (bars.length > 2000) bars.splice(0, bars.length - 2000);
      }
      candleRef.current?.update(toCandle(b, srcRef.current));
      volRef.current?.update(volOf(b, srcRef.current));
      if (!last || b.t !== last.t) layoutRef.current();
    });
    return () => {
      alive = false;
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- data.candles is the first-paint seed only
  }, [symbol, tf, dp]);

  // Event overlay: each release as a shaded band over its odds window (30 min before to 60 after),
  // positioned imperatively on every pan/zoom; the next release out of view becomes an edge chip that
  // zooms to it, and a "Now" chip brings the last bar back.
  useEffect(() => {
    const ov = overlay.current;
    if (!ov) return;
    ov.replaceChildren();
    const nodes = marketEvents.map((e) => {
      const n = document.createElement("a");
      n.className = c.ev;
      n.href = `/e/${e.id}`;
      n.dataset.kind = e.kind;
      n.title = `${e.title} · ${new Date(e.releaseAt).toLocaleString()} · shaded: 30 min before to 60 after, the odds' window`;
      const tag = document.createElement("span");
      tag.className = c.evTag;
      tag.textContent = e.short;
      n.append(tag);
      ov.append(n);
      return { n, tag, e };
    });
    const edge = document.createElement("button");
    edge.type = "button";
    edge.className = c.edge;
    edge.hidden = true;
    const home = document.createElement("button");
    home.type = "button";
    home.className = c.home;
    home.textContent = "← Now";
    home.title = "Back to the latest bar";
    home.hidden = true;
    home.onclick = () => fitRef.current();
    ov.append(edge, home);
    let edgeTarget: (typeof marketEvents)[number] | null = null;
    edge.onclick = () => {
      const chart = chartRef.current;
      const bars = barsRef.current;
      if (!chart || !bars.length || !edgeTarget) return;
      const ts = chart.timeScale();
      const step = TF_SEC[tf];
      const n = bars.length;
      const aheadSec = edgeTarget.releaseAt / 1000 + BAND_AFTER - bars[n - 1]!.t;
      // The chart can only scroll about a screen past the last candle (whitespace does not count), so
      // a release in reach is zoomed to with the recent candles; one beyond it switches to the finest
      // timeframe that reaches it, which opens fitted to the release (fitRange).
      if (Math.ceil(aheadSec / step) + 8 <= FIT_AHEAD_BARS) {
        const end = logicalOf(bars, edgeTarget.releaseAt / 1000 + BAND_AFTER, step)!;
        ts.setVisibleLogicalRange({ from: Math.max(0, n - FIT_HISTORY) as Logical, to: (end + 8) as Logical });
        return;
      }
      const to = tfReaching(aheadSec);
      if (to && to !== tf) setTf(to);
    };
    layoutRef.current = () => {
      const chart = chartRef.current;
      const bars = barsRef.current;
      if (!chart || !bars.length) return;
      const ts = chart.timeScale();
      const step = TF_SEC[tf];
      const plot = ov.clientWidth - (chart.priceScale("right").width() || 60);
      const now = Date.now();
      // logicalToCoordinate answers whole bars only (a fraction gives NaN): interpolate between neighbours.
      const x = (sec: number) => {
        const lg = logicalOf(bars, sec, step);
        if (lg === null || !Number.isFinite(lg)) return null;
        const i = Math.floor(lg);
        const a = ts.logicalToCoordinate(i as Logical);
        if (a === null || !Number.isFinite(a)) return null;
        if (lg === i) return a;
        const b = ts.logicalToCoordinate((i + 1) as Logical);
        return b === null || !Number.isFinite(b) ? a : a + (lg - i) * (b - a);
      };
      let offRight: (typeof nodes)[number] | null = null;
      // Every tag in view, pinned to its release line; placeTags keeps close releases (Fed and CPI a day
      // apart on 1h) on one row by flipping side or dropping the countdown before it stacks a second row.
      const shown: { tag: HTMLSpanElement; left: number; xr: number; full: string; short: string }[] = [];
      for (const node of nodes) {
        const { n, tag, e } = node;
        const rel = e.releaseAt / 1000;
        const x0 = x(rel - BAND_BEFORE);
        const x1 = x(rel + BAND_AFTER);
        const future = e.releaseAt > now;
        if (x0 === null || x1 === null || x1 < 0 || x0 > plot) {
          n.style.display = "none";
          if (future && x0 !== null && x0 > plot && (!offRight || e.releaseAt < offRight.e.releaseAt)) offRight = node;
          continue;
        }
        const left = Math.max(0, x0);
        const w = Math.max(3, Math.min(plot, x1) - left);
        n.style.display = "";
        n.style.transform = `translateX(${Math.round(left)}px)`;
        n.style.width = `${Math.round(w)}px`;
        const xr = x(rel);
        const relPx = xr === null ? 0 : Math.round(Math.max(0, Math.min(w - 1, xr - left)));
        n.style.setProperty("--rel", `${relPx}px`);
        n.dataset.future = String(future);
        n.dataset.live = String(!future && now < e.releaseAt + BAND_AFTER * 1000);
        shown.push({ tag, left, xr: left + relPx, full: future ? `${e.short} · ${relTime(e.releaseAt, now)}` : e.short, short: e.short });
      }
      const widths = shown.map((t) => {
        t.tag.textContent = t.full;
        const full = t.tag.offsetWidth;
        t.tag.textContent = t.short;
        return { x: t.xr, full, short: t.tag.offsetWidth };
      });
      const placed = placeTags(widths, plot);
      let rowsUsed = 0;
      shown.forEach((t, i) => {
        const p = placed[i]!;
        t.tag.hidden = p.hidden;
        if (p.hidden) return;
        rowsUsed = Math.max(rowsUsed, p.row + 1);
        t.tag.textContent = p.short ? t.short : t.full;
        t.tag.style.left = `${Math.round(p.left - t.left)}px`;
        t.tag.style.top = `${TAG_TOP + p.row * TAG_ROW}px`;
      });
      const rows: [number, number][][] = Array.from({ length: rowsUsed }, () => []);
      shown.forEach((t, i) => {
        const p = placed[i]!;
        if (!p.hidden) rows[p.row]!.push([p.left, p.left + (p.short ? widths[i]!.short : widths[i]!.full)]);
      });
      const fits = (span: [number, number]) => rows.findIndex((r) => r.every(([a, b]) => span[1] <= a || span[0] >= b));
      edgeTarget = offRight?.e ?? null;
      if (edgeTarget) {
        edge.hidden = false;
        edge.style.right = `${Math.round(ov.clientWidth - plot + 6)}px`;
        edge.textContent = `${edgeTarget.short} · ${relTime(edgeTarget.releaseAt, now)} →`;
        const reach = Math.ceil((edgeTarget.releaseAt / 1000 + BAND_AFTER - bars[bars.length - 1]!.t) / step) + 8 <= FIT_AHEAD_BARS ? tf : tfReaching(edgeTarget.releaseAt / 1000 + BAND_AFTER - bars[bars.length - 1]!.t);
        edge.title = reach && reach !== tf ? `Show ${edgeTarget.title} on the ${reach} chart` : `Show ${edgeTarget.title} on the chart`;
        const ew = edge.offsetWidth + 6;
        const row = fits([plot - 6 - ew, plot]);
        edge.style.top = `${TAG_TOP + (row < 0 ? rows.length : row) * TAG_ROW}px`;
      } else edge.hidden = true;
      const lastX = ts.logicalToCoordinate((bars.length - 1) as Logical);
      home.hidden = lastX === null || !Number.isFinite(lastX) || (lastX >= 0 && lastX <= plot);
    };
    layoutRef.current();
    const t = setInterval(() => layoutRef.current(), 30_000);
    return () => clearInterval(t);
  }, [marketEvents, tf]);

  // Price lines: position entry and liquidation, TP/SL, resting orders, and the ticket preview.
  useEffect(() => {
    const series = candleRef.current;
    if (!series) return;
    const lines: IPriceLine[] = [];
    const add = (price: number | null | undefined, color: string, title: string, style = LineStyle.Dashed, width: 1 | 2 = 1) => {
      if (!price || !Number.isFinite(price) || price <= 0) return;
      lines.push(series.createPriceLine({ price, color, title, lineStyle: style, lineWidth: width, axisLabelVisible: true }));
    };
    const acct = status.phase === "ready" ? status.data : status.phase === "error" ? status.last : null;
    if (acct) {
      for (const p of acct.account.positions.filter((q) => q.symbol === symbol)) {
        add(p.entryPrice, PAL.entry, `Entry ${p.side === "long" ? "L" : "S"} ${p.size.toPrecision(3)}`, LineStyle.Solid);
        add(p.phoenixLiquidationPrice, PAL.liq, "Liq", LineStyle.Solid, 2);
        const tr = acct.triggers[`${p.symbol}:${p.subaccountIndex}`];
        add(tr?.takeProfit, PAL.up, "TP");
        add(tr?.stopLoss, PAL.stop, "SL");
      }
      for (const o of acct.orders.filter((q) => q.symbol === symbol).slice(0, 12)) {
        add(o.price, withAlpha(o.side === "buy" ? PAL.up : PAL.down, 0.7), `${o.side === "buy" ? "Bid" : "Ask"} ${o.size.toPrecision(3)}`, LineStyle.Dotted);
      }
    }
    if (preview && preview.symbol === symbol) {
      add(preview.price, withAlpha(PAL.accent, 0.85), "Limit", LineStyle.LargeDashed);
      add(preview.liq, withAlpha(PAL.liq, 0.75), "Liq if filled", LineStyle.LargeDashed);
      add(preview.takeProfit, withAlpha(PAL.up, 0.6), "TP", LineStyle.LargeDashed);
      add(preview.stopLoss, withAlpha(PAL.stop, 0.6), "SL", LineStyle.LargeDashed);
    }
    return () => {
      for (const l of lines) series.removePriceLine(l);
    };
    // themeTick: redraw the lines in the new theme's colours.
  }, [status, preview, symbol, tf, themeTick]);

  return (
    <div className={c.wrap}>
      <div className={c.toolbar}>
        <div className={c.tfs} role="group" aria-label="Timeframe">
          {CHART_TFS.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={tf === t}
              onClick={() => {
                setTf(t);
                writePref(TF_KEY, t);
              }}
            >
              {t}
            </button>
          ))}
        </div>
        <span className={c.sep} />
        <div className={c.tfs} role="group" aria-label="Price source">
          {(["mark", "last"] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={src === s}
              onClick={() => {
                setSrc(s);
                writePref(SRC_KEY, s);
              }}
              title={s === "mark" ? "Phoenix mark price (what liquidations use)" : "Last traded price"}
            >
              {s === "mark" ? "Mark" : "Last"}
            </button>
          ))}
        </div>
        <span className={c.evKey}>
          <i aria-hidden="true" /> Release windows that move {symbol}
        </span>
        {loading ? <span className={c.loading}>Loading…</span> : null}
        {err ? <span className={c.err}>{err}</span> : null}
      </div>
      <div className={c.stage}>
        <div ref={legend} className={c.legend} aria-hidden="true" />
        <div ref={host} className={c.host} />
        <div ref={overlay} className={c.overlay} />
      </div>
    </div>
  );
}

function toCandle(b: Bar, src: Source) {
  const time = localSec(b.t) as UTCTimestamp;
  return src === "mark" ? { time, open: b.mo, high: b.mh, low: b.ml, close: b.mc } : { time, open: b.o, high: b.h, low: b.l, close: b.c };
}

function volOf(b: Bar, src: Source) {
  const up = src === "mark" ? b.mc >= b.mo : b.c >= b.o;
  return { time: localSec(b.t) as UTCTimestamp, value: b.v, color: withAlpha(up ? PAL.up : PAL.down, 0.28) };
}

/** The theme-dependent chart options: axis text, grid, crosshair and scale borders. */
function themeOptions(p: ChartPalette) {
  return {
    grid: { vertLines: { color: p.grid }, horzLines: { color: p.grid } },
    crosshair: { vertLine: { color: p.cross, labelBackgroundColor: p.label }, horzLine: { color: p.cross, labelBackgroundColor: p.label } },
    rightPriceScale: { borderColor: p.axis },
    timeScale: { borderColor: p.axis },
  };
}

function candleColors(p: ChartPalette) {
  return { upColor: p.up, downColor: p.down, wickUpColor: p.up, wickDownColor: p.down };
}

function lastOHLC(bars: Bar[], src: Source) {
  const b = bars[bars.length - 1];
  return b ? toCandle(b, src) : null;
}

function readPref<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
function writePref(key: string, v: string) {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* private mode */
  }
}
