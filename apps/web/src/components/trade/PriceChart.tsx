"use client";
import { useEffect, useRef, useState } from "react";
import { createChart, CandlestickSeries, HistogramSeries, LineSeries, createSeriesMarkers, type IChartApi, type ISeriesApi, type UTCTimestamp, type SeriesMarker, type Time, ColorType, CrosshairMode } from "lightweight-charts";
import { useQuery } from "@tanstack/react-query";
import { ChartCandlestick, ChartLine, Maximize2, Minimize2 } from "lucide-react";
import { indicators, type Candle } from "@axior/financial-engine";
import { api } from "@/lib/api";
import { chartUrl } from "@/components/babygecko/data";
import { useApp, type Workspace } from "@/store/app";
import { useWorkspaceCtx } from "@/store/workspace";
import { Segmented, SourceTag, ErrorNote } from "@/components/ui";
import { AxiorLoader } from "@/components/Brand";
import type { Fill, PerpPosition } from "@axior/paper-trading";

const fmtFib = (x: number) => (x >= 1 ? x.toLocaleString("en-US", { maximumFractionDigits: 2 }) : x.toPrecision(4));
interface ChartData { volume24hSeries?: {time:number; value:number}[]; coinId: string; days: number; granularity: string; candles: Candle[]; prices: { time: number; value: number }[]; unavailable?: string }

const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

export function PriceChart({ coinId, assetId, fills, perps }: { coinId: string; assetId: string; fills: Fill[]; perps: PerpPosition[] }) {
  const ws = useApp((s) => s.workspace);
  const setWs = useApp((s) => s.setWorkspace);
  const theme = useApp((s) => s.theme);
  const wrapRef = useRef<HTMLDivElement>(null);
  const elRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const readout = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  /** BabyGecko's own overlays for exactly this market (never the user's orders, positions or drawings). */
  const overlay = useWorkspaceCtx((s) => s.overlays[assetId]);
  const clearOverlay = useWorkspaceCtx((s) => s.clearOverlay);

  const hourly = !!ws.hourly;
  const q = useQuery({ queryKey: ["chart", coinId, ws.days, hourly], queryFn: () => api<ChartData>(chartUrl(coinId, ws.days, hourly)), refetchInterval: 120_000, placeholderData: (p) => p?.data.coinId === coinId && p.data.days === ws.days && (p.data.granularity === "1h") === hourly ? p : undefined });

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === wrapRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  useEffect(() => {
    const el = elRef.current;
    const data = q.data?.data;
    if (!el || !data || data.candles.length === 0) return;
    const last = data.candles[data.candles.length - 1]!.close;
    const decimals = last >= 1 ? 2 : Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(Math.max(last, 1e-12)))));
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: css("--text-3"), fontFamily: "var(--font-geist-mono), monospace", fontSize: 11, attributionLogo: false, panes: { separatorColor: css("--border") } },
      grid: { vertLines: { color: css("--chart-grid") }, horzLines: { color: css("--chart-grid") } },
      rightPriceScale: { borderColor: css("--border"), scaleMargins: { top:0.13, bottom:data.volume24hSeries?.length ? 0.23 : 0.1 } },
      timeScale: { rightOffset: 3, borderColor: css("--border"), timeVisible: hourly || data.days <= 30, secondsVisible: false },
      crosshair: { mode: CrosshairMode.Normal },
    });
    chartRef.current = chart;
    const up = css("--pos"), down = css("--neg");
    const candles = data.candles.map((c) => ({ ...c, time: c.time as UTCTimestamp }));
    let main: ISeriesApi<"Candlestick"> | ISeriesApi<"Line">;
    // Keep BabyGecko zones within ±20% of the last close in view (farther zones are listed in the legend, not squeezed in).
    const zp = [...(overlay?.zones ?? []).flatMap((z) => [z.low, z.high]), ...(overlay?.fib?.levels ?? []).map((l) => l.price)].filter((x) => Math.abs(x / last - 1) <= 0.2);
    const autoscaleInfoProvider = zp.length ? (orig: () => { priceRange: { minValue: number; maxValue: number } } | null) => { const r = orig(); if (!r) return r; return { ...r, priceRange: { minValue: Math.min(r.priceRange.minValue, ...zp), maxValue: Math.max(r.priceRange.maxValue, ...zp) } }; } : undefined;
    if (ws.chartType === "candles") {
      main = chart.addSeries(CandlestickSeries, { upColor: up, downColor: down, wickUpColor: up, wickDownColor: down, borderVisible: false, ...(autoscaleInfoProvider ? { autoscaleInfoProvider } : {}) });
      main.setData(candles);
    } else {
      main = chart.addSeries(LineSeries, { color: css("--brand"), lineWidth: 2, ...(autoscaleInfoProvider ? { autoscaleInfoProvider } : {}) });
      main.setData(candles.map((c) => ({ time: c.time, value: c.close })));
    }
    main.applyOptions({ priceFormat: { type:"price", precision:decimals, minMove:10 ** -decimals } });
    // The market chart feed is a rolling 24-hour volume series, never candle volume.
    // Only use samples known at the candle close, and never backfill from a future sample.
    const samples = data.volume24hSeries ?? [];
    const volumes = new Map<number, number>();
    if (samples.length) {
      let idx = 0;
      for (const c of candles) {
        while (idx + 1 < samples.length && samples[idx + 1]!.time <= c.time) idx++;
        const pt = samples[idx]!;
        if (pt.time <= c.time && Number.isFinite(pt.value)) volumes.set(c.time, pt.value);
      }
      const volume = chart.addSeries(HistogramSeries, { priceScaleId: "rollingVolume", priceFormat:{type:"volume"}, priceLineVisible:false, lastValueVisible:false });
      volume.priceScale().applyOptions({scaleMargins:{top:0.85,bottom:0}});
      volume.setData(candles.flatMap(c => volumes.has(c.time) ? [{time:c.time, value:volumes.get(c.time)!,color:(c.close>=c.open ? up : down) + "4d"}] : []));
    }
    const byTime = new Map(candles.map(c => [c.time,c] as const));
    const compact = new Intl.NumberFormat("en-US",{notation:"compact", maximumFractionDigits:2});
    const show = (c:typeof candles[number]) => {
      const el = readout.current;
      if (!el) return;
      const volume = volumes.get(c.time);
      const values = [c.open,c.high,c.low,c.close].map(n => n.toFixed(decimals));
      values.push(volume == null ? "—" : "$"+compact.format(volume));
      el.style.setProperty("--tick", c.close >= c.open ? up : down);
      el.querySelectorAll("b").forEach((node,i) => { node.textContent = values[i] ?? ""; });
    };
    const current = candles[candles.length-1]!;
    show(current);
    chart.subscribeCrosshairMove(event => show(byTime.get(event.time as UTCTimestamp) ?? current));
    const closes = data.candles.map((c) => c.close);
    const line = (vals: (number | null)[], color: string, pane = 0, width: 1 | 2 = 1) => {
      const s = chart.addSeries(LineSeries, { color, lineWidth: width, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }, pane);
      s.setData(vals.flatMap((v, i) => (v == null ? [] : [{ time: candles[i]!.time, value: v }])));
      return s;
    };
    if (ws.indicators.sma20) line(indicators.sma(closes, 20), "#E9B44C");
    if (ws.indicators.ema50) line(indicators.ema(closes, 50), css("--mint"));
    if (ws.indicators.bb) {
      const b = indicators.bollinger(closes, 20, 2);
      line(b.upper, "#8B95A7");
      line(b.lower, "#8B95A7");
    }
    if (ws.indicators.rsi) {
      const r = line(indicators.rsi(closes, 14), "#A78BFA", 1);
      r.createPriceLine({ price: 70, color: css("--border-strong"), lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
      r.createPriceLine({ price: 30, color: css("--border-strong"), lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
      chart.panes()[1]?.setHeight(90);
    }
    if (ws.indicators.macd) {
      // MACD 12/26/9 on the same candles; histogram + MACD + signal in their own pane.
      const pane = ws.indicators.rsi ? 2 : 1;
      const m = indicators.macd(closes, 12, 26, 9);
      const h = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane);
      h.setData(m.histogram.flatMap((v, i) => (v == null ? [] : [{ time: candles[i]!.time, value: v, color: v >= 0 ? up : down }])));
      line(m.macd, css("--brand"), pane); line(m.signal, "#E9B44C", pane);
      chart.panes()[pane]?.setHeight(90);
    }
    // Demo fill markers (synchronized with the ledger) and open-position price lines.
    const first = candles[0]!.time as number;
    const markers: SeriesMarker<Time>[] = fills
      .filter((f) => f.assetId === assetId && f.at / 1000 >= first)
      .map((f) => {
        const t = Math.floor(f.at / 1000);
        const c = [...candles].reverse().find((x) => (x.time as number) <= t) ?? candles[candles.length - 1]!;
        const buy = f.side === "BUY" || f.side === "LONG";
        return { time: c.time, position: buy ? "belowBar" : "aboveBar", color: buy ? up : down, shape: buy ? "arrowUp" : "arrowDown", text: `${f.side} ${Number(f.quantity).toPrecision(3)}` } as SeriesMarker<Time>;
      });
    if (markers.length) createSeriesMarkers(main, markers);
    for (const p of perps.filter((p) => p.assetId === assetId && p.status === "OPEN")) {
      main.createPriceLine({ price: Number(p.entryPrice), color: css("--brand"), lineWidth: 1, lineStyle: 0, title: `Entry ${p.side}` });
      if (p.takeProfit) main.createPriceLine({ price: Number(p.takeProfit), color: up, lineWidth: 1, lineStyle: 2, title: "TP" });
      if (p.stopLoss) main.createPriceLine({ price: Number(p.stopLoss), color: down, lineWidth: 1, lineStyle: 2, title: "SL" });
    }
    // BabyGecko zones: dashed band edges labeled BG S1/R1 (color plus label, not color alone).
    for (const z of overlay?.zones ?? []) {
      const color = z.kind === "support" ? up : down;
      main.createPriceLine({ price: z.high, color, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: z.low === z.high ? z.label : `${z.label} top` });
      if (z.low !== z.high) main.createPriceLine({ price: z.low, color, lineWidth: 1, lineStyle: 3, axisLabelVisible: false, title: `${z.label} base` });
    }
    // BabyGecko Fibonacci: dotted lines labeled with the ratio and the candle timeframe it was computed on.
    for (const l of overlay?.fib?.levels ?? []) {
      main.createPriceLine({ price: l.price, color: css("--brand"), lineWidth: 1, lineStyle: 1, axisLabelVisible: l.ratio === 0.5 || l.ratio === 0.618, title: `Fib ${(l.ratio * 100).toFixed(1)}% · ${overlay!.fib!.timeframe}` });
    }
    chart.timeScale().fitContent();
    return () => {
      chart.remove();
      chartRef.current = null;
    };
  }, [q.data, ws.chartType, ws.indicators, theme, fills, perps, assetId, overlay]);

  const ind = (k: keyof Workspace["indicators"], label: string) => (
    <button aria-pressed={!!ws.indicators[k]} onClick={() => setWs({ indicators: { ...ws.indicators, [k]: !ws.indicators[k] } })} className={`rounded px-1.5 py-0.5 text-[11px] ${ws.indicators[k] ? "bg-raised text-fg" : "text-fg-3 hover:text-fg-2"}`}>{label}</button>
  );

  return (
    <div ref={wrapRef} className="price-chart flex h-full min-h-[280px] flex-col bg-surface">
      <div className="chart-tools flex shrink-0 items-center gap-2 overflow-x-auto border-b border-line px-3 py-2">
        <Segmented label="Timeframe" value={hourly ? "1h" : String(ws.days)} onChange={(v) => (v === "1h" ? setWs({ days: 7, hourly: true }) : setWs({ days: Number(v) as Workspace["days"], hourly: false }))} options={[{ value: "1h", label: "1H" }, { value: "1", label: "1D" }, { value: "7", label: "7D" }, { value: "30", label: "1M" }, { value: "90", label: "3M" }, { value: "365", label: "1Y" }]} />
        <Segmented label="Chart type" value={ws.chartType} onChange={(t) => setWs({ chartType: t })} options={[{ value: "candles", label: <><ChartCandlestick size={15} aria-hidden/><span className="sr-only">Candles</span></> }, { value: "line", label: <><ChartLine size={15} aria-hidden/><span className="sr-only">Line</span></> }]} />
        <div className="flex items-center gap-0.5" role="group" aria-label="Indicators">
          {ind("sma20", "SMA 20")}{ind("ema50", "EMA 50")}{ind("bb", "BB 20,2")}{ind("rsi", "RSI 14")}{ind("macd", "MACD 12,26,9")}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => (fullscreen ? document.exitFullscreen() : wrapRef.current?.requestFullscreen())} aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen chart"} className="rounded p-1 text-fg-3 hover:text-fg">
            {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </div>
      {!!q.data?.data.candles.length && (
        <div className="chart-readout" ref={readout}>
          {["O","H","L","C", ...(q.data.data.volume24hSeries?.length ? ["Vol 24h"] : [])].map(label =>
            <span key={label} title={label === "Vol 24h" ? "Rolling 24-hour USD volume at candle close" : undefined}>{label} <b>—</b></span>)}
          <span className="ml-auto">{q.data.data.granularity} candles</span>
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        {q.isLoading && <div className="absolute inset-0 flex items-center justify-center"><AxiorLoader variant="mark" size={32} /></div>}
        {q.error && <ErrorNote error={q.error} />}
        {q.data && q.data.data.candles.length === 0 && <p className="p-4 text-fg-3" data-testid="chart-unavailable">{q.data.data.unavailable ?? "CoinGecko returned no candle history for this asset and timeframe."}</p>}
        <div ref={elRef} className="absolute inset-0" aria-label="Price chart" role="img" />
        {overlay && (overlay.zones.length > 0 || overlay.fib) && (
          <div className="absolute left-2 top-2 z-10 flex items-center gap-2 rounded-md border border-line bg-surface/90 px-2 py-1 text-[10px] text-fg-2 backdrop-blur" data-testid="chart-bg-overlay">
            {overlay.zones.length > 0 && <span><b className="text-fg">BabyGecko zones</b> · {[...new Set(overlay.zones.map((z) => z.timeframe ?? "1D"))].join(" + ")} levels engine · {overlay.zones.filter((z) => z.kind === "support").length} support / {overlay.zones.filter((z) => z.kind === "resistance").length} resistance{overlay.sourceAt ? ` · ${new Date(overlay.sourceAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })} IST` : ""}</span>}
            {overlay.fib && <span data-testid="chart-bg-fib"><b className="text-fg">Fibonacci</b> · {overlay.fib.timeframe} candles · {overlay.fib.direction === "UP" ? "up-swing" : "down-swing"} {fmtFib(overlay.fib.low.price)} → {fmtFib(overlay.fib.high.price)}</span>}
            <button onClick={() => clearOverlay(assetId)} className="rounded border border-line px-1 text-fg-3 hover:text-fg" data-testid="chart-bg-overlay-clear">Clear</button>
          </div>
        )}
      </div>
      {q.data && <div className="flex shrink-0 items-center justify-between gap-1 border-t border-line px-3 py-1.5 text-[10px] text-fg-3">
        <SourceTag source="CoinGecko OHLC" fetchedAt={q.data.meta?.fetchedAt} cacheStatus={q.data.meta?.cacheStatus}/>
        <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer" className="truncate hover:underline">Lightweight Charts™ by TradingView</a>
      </div>}
    </div>
  );
}
