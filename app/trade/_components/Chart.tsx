"use client";

import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type Logical,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState } from "react";
import { barFromFrame, barsFromApi, CHART_TFS, DEFAULT_TF, localSec, logicalOf, TF_SEC, type Bar, type ChartTf } from "@/lib/terminal/candles";
import { feed } from "@/lib/terminal/feed";
import { px, relTime } from "@/lib/terminal/format";
import { ticketPreview } from "@/lib/terminal/preview";
import { eventsFor } from "@/lib/terminal/risk";
import { useSlice } from "@/lib/terminal/store";
import { barsFromRows } from "../_lib/wire";
import { useTerminal } from "./context";
import c from "./chart.module.css";

const UP = "#3ee0c5";
const DOWN = "#ff6b6b";
const TF_KEY = "brace.chart.tf";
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
  const barsRef = useRef<Bar[]>([]);
  const seeded = useRef(false);
  const layoutRef = useRef<() => void>(() => undefined);
  const [tf, setTf] = useState<ChartTf>(() => readPref(TF_KEY, CHART_TFS, DEFAULT_TF));
  const [src, setSrc] = useState<Source>(() => readPref(SRC_KEY, ["mark", "last"] as Source[], "mark"));
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const srcRef = useRef<Source>(src);
  const status = useSlice(account.status);
  const preview = useSlice(ticketPreview);

  const marketEvents = useMemo(
    () => eventsFor(symbol, data.row.assetClass, events, data.now - 13 * 86_400_000, 45 * 86_400_000),
    [symbol, data.row.assetClass, events, data.now],
  );
  const nextReleaseRef = useRef<number | null>(null);
  useEffect(() => {
    nextReleaseRef.current = marketEvents.find((e) => e.releaseAt > Date.now())?.releaseAt ?? null;
  }, [marketEvents]);

  // Create the chart once per market.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const font = getComputedStyle(el).fontFamily;
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#8b8b90",
        fontFamily: font,
        fontSize: 11,
        attributionLogo: true,
      },
      grid: { vertLines: { color: "rgba(255,255,255,0.035)" }, horzLines: { color: "rgba(255,255,255,0.035)" } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "rgba(255,255,255,0.25)", labelBackgroundColor: "#26262a" },
        horzLine: { color: "rgba(255,255,255,0.25)", labelBackgroundColor: "#26262a" },
      },
      rightPriceScale: { borderColor: "rgba(255,255,255,0.07)", scaleMargins: { top: 0.12, bottom: 0.2 } },
      timeScale: { borderColor: "rgba(255,255,255,0.07)", rightOffset: 14, timeVisible: true, secondsVisible: false },
      localization: { priceFormatter: (p: number) => px(p, dp) },
    });
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: UP,
      downColor: DOWN,
      borderVisible: false,
      wickUpColor: UP,
      wickDownColor: DOWN,
      priceFormat: { type: "price", precision: dp, minMove: 10 ** -dp },
    });
    const vol = chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    chartRef.current = chart;
    candleRef.current = candles;
    volRef.current = vol;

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
    return () => {
      ro.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      volRef.current = null;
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
      if (fit) {
        // Leave room on the right for the next release that moves this market (up to ~60 bars ahead).
        const step = TF_SEC[tf];
        const lastT = bars[bars.length - 1]?.t ?? 0;
        const nextRel = nextReleaseRef.current;
        const ahead = nextRel && lastT ? Math.ceil((nextRel / 1000 - lastT) / step) + 4 : 0;
        const right = Math.min(60, Math.max(14, ahead));
        chartRef.current?.timeScale().applyOptions({ rightOffset: right });
        chartRef.current?.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - 140) as Logical, to: (bars.length + right) as Logical });
      }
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

  // Event overlay: vertical markers positioned imperatively on every pan/zoom.
  useEffect(() => {
    const ov = overlay.current;
    if (!ov) return;
    ov.replaceChildren();
    const nodes = marketEvents.map((e) => {
      const n = document.createElement("a");
      n.className = c.ev;
      n.href = `/e/${e.id}`;
      n.dataset.kind = e.kind;
      n.dataset.future = String(e.releaseAt > Date.now());
      n.title = `${e.title} · ${new Date(e.releaseAt).toLocaleString()}`;
      const tag = document.createElement("span");
      tag.className = c.evTag;
      tag.textContent = e.short;
      n.append(tag);
      ov.append(n);
      return { n, tag, e };
    });
    layoutRef.current = () => {
      const chart = chartRef.current;
      const bars = barsRef.current;
      if (!chart || !bars.length) return;
      const ts = chart.timeScale();
      const step = TF_SEC[tf];
      const width = ov.clientWidth;
      const now = Date.now();
      for (const { n, tag, e } of nodes) {
        const lg = logicalOf(bars, e.releaseAt / 1000, step);
        const x = lg === null ? null : ts.logicalToCoordinate(lg as Logical);
        if (x === null || x < 0 || x > width - 60) {
          n.style.display = "none";
          continue;
        }
        n.style.display = "";
        n.style.transform = `translateX(${Math.round(x)}px)`;
        n.dataset.flip = String(x > width - 190);
        n.dataset.future = String(e.releaseAt > now);
        tag.textContent = e.releaseAt > now ? `${e.short} · ${relTime(e.releaseAt, now)}` : e.short;
      }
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
        add(p.entryPrice, "rgba(235,235,240,0.7)", `Entry ${p.side === "long" ? "L" : "S"} ${p.size.toPrecision(3)}`, LineStyle.Solid);
        add(p.phoenixLiquidationPrice, "#ff8b73", "Liq", LineStyle.Solid, 2);
        const tr = acct.triggers[`${p.symbol}:${p.subaccountIndex}`];
        add(tr?.takeProfit, UP, "TP");
        add(tr?.stopLoss, "#ebb02d", "SL");
      }
      for (const o of acct.orders.filter((q) => q.symbol === symbol).slice(0, 12)) {
        add(o.price, o.side === "buy" ? "rgba(62,224,197,0.7)" : "rgba(255,107,107,0.7)", `${o.side === "buy" ? "Bid" : "Ask"} ${o.size.toPrecision(3)}`, LineStyle.Dotted);
      }
    }
    if (preview && preview.symbol === symbol) {
      add(preview.price, "rgba(64,241,240,0.8)", "Limit", LineStyle.LargeDashed);
      add(preview.liq, "rgba(255,139,115,0.75)", "Liq if filled", LineStyle.LargeDashed);
      add(preview.takeProfit, "rgba(62,224,197,0.6)", "TP", LineStyle.LargeDashed);
      add(preview.stopLoss, "rgba(235,176,45,0.6)", "SL", LineStyle.LargeDashed);
    }
    return () => {
      for (const l of lines) series.removePriceLine(l);
    };
  }, [status, preview, symbol, tf]);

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
          <i aria-hidden="true" /> Scheduled releases that move {symbol}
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
  return { time: localSec(b.t) as UTCTimestamp, value: b.v, color: up ? "rgba(62,224,197,0.28)" : "rgba(255,107,107,0.28)" };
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
