"use client";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
  type SeriesMarker,
  type Time,
  ColorType,
  CrosshairMode,
} from "lightweight-charts";
import { indicators, type Candle } from "@axior/financial-engine";
import type { Fill, PerpPosition } from "@axior/paper-trading";
import { volumeStudies } from "@/lib/chart-bars";
import { useApp } from "@/store/app";
import { useWorkspaceCtx } from "@/store/workspace";
import { keyLevels, type Drawing, type Point, type Plan, type Ticket } from "./chart-model";
import { ChartInk } from "./ChartInk";

const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const stamp = (v: number) => v as UTCTimestamp;
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
export type Surface = { chart: IChartApi; main: ISeriesApi<"Candlestick"> | ISeriesApi<"Line"> };
export type Feed = {
  snapshotAt?: number;
  stale?: boolean;
  provider?: string;
  label?: string;
  coinId: string;
  granularity: string;
  seconds?: number;
  candles: Candle[];
  pool?: { liquidity?: number | null; observed?: number; stale?: boolean; address: string; name: string; dex: string } | null;
  unavailable?: string;
  source?: string;
};
type Props = {
  data: Feed;
  assetId: string;
  fills: Fill[];
  perps: PerpPosition[];
  surface: RefObject<Surface | null>;
  drawings: Drawing[];
  pending: Point | null;
  pick: (point: Point) => void;
  plan: Plan | null;
  updatePlan: (p: Plan) => void;
  ticket: Ticket | null;
};

export function ChartCanvas({ data, assetId, fills, perps, surface, drawings, pending, pick, plan, updatePlan, ticket }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLDivElement>(null);
  const ws = useApp((s) => s.workspace);
  const theme = useApp((s) => s.theme);
  const overlay = useWorkspaceCtx((s) => s.overlays[assetId]);
  const { indicators: ind, chartType } = ws;
  const [ready, setReady] = useState<Surface | null>(null);
  const { candles, seconds } = data;
  const last = candles.at(-1)!;
  const precision = Math.min(12, Math.max(2, 4 - Math.floor(Math.log10(last.close))));
  const hasVolume = candles.some((c) => c.volume != null);
  const sessionVwap = ind.vwap && (seconds ?? 86400) < 86400;
  const anchor = [...drawings].reverse().find((d) => d.kind === "anchor")?.a.time;
  const pickRef = useRef(pick);
  useLayoutEffect(() => {
    pickRef.current = pick;
  });
  const viewport = useRef<{ from: number; to: number } | null>(null);

  // The chart remains mounted during data refresh, tool changes, and order edits.
  useLayoutEffect(() => {
    const chart = createChart(host.current!, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: css("--text-3"),
        fontFamily: "monospace",
        fontSize: 11,
        attributionLogo: false,
        panes: { separatorColor: css("--border") },
      },
      grid: { vertLines: { color: css("--chart-grid") }, horzLines: { color: css("--chart-grid") } },
      rightPriceScale: { borderColor: css("--border") },
      timeScale: {
        rightOffset: 4,
        borderColor: css("--border"),
        timeVisible: !["1d", "1w", "4d"].includes(data.granularity),
        secondsVisible: false,
      },
      crosshair: { mode: CrosshairMode.Normal },
    });
    const up = css("--pos"),
      down = css("--neg");
    const main =
      chartType === "candles"
        ? chart.addSeries(CandlestickSeries, {
            upColor: up,
            downColor: down,
            wickUpColor: up,
            wickDownColor: down,
            borderVisible: false,
          })
        : chart.addSeries(LineSeries, { color: css("--brand-fg"), lineWidth: 2 });
    const obj = { chart, main };
    surface.current = obj;
    setReady(obj);
    chart.subscribeClick((e) => {
      if (!e.point || typeof e.time !== "number" || e.point.y > chart.paneSize().height) return;
      const price = main.coordinateToPrice(e.point.y);
      if (price && price > 0) pickRef.current({ time: e.time, price });
    });
    return () => {
      const range = chart.timeScale().getVisibleLogicalRange();
      if (range) viewport.current = range;
      surface.current = null;
      chart.remove();
    };
  }, [chartType, theme, surface, data.granularity]);

  useLayoutEffect(() => {
    if (!ready || surface.current !== ready) return;
    const { chart, main } = ready,
      scale = chart.timeScale();
    const previous = main.data();
    const range = scale.getVisibleLogicalRange();
    main.applyOptions({ priceFormat: { type: "price", precision, minMove: 10 ** -precision } });
    if (main.seriesType() === "Line")
      (main as ISeriesApi<"Line">).setData(candles.map((c) => ({ time: stamp(c.time), value: c.close })));
    else (main as ISeriesApi<"Candlestick">).setData(candles.map((c) => ({ ...c, time: stamp(c.time) })));
    if (range && previous.length) {
      // Keep the same historical bars visible when a rolling API window drops its oldest points.
      const shift = candles.findIndex((c) => c.time === previous[0]!.time);
      const delta = shift >= 0 ? shift : -previous.findIndex((c) => c.time === candles[0]!.time);
      const offset = range.to >= previous.length - 1 ? candles.length - previous.length : delta;
      scale.setVisibleLogicalRange({ from: range.from + offset, to: range.to + offset });
    } else if (viewport.current) scale.setVisibleLogicalRange(viewport.current);
    else
      scale.setVisibleLogicalRange({
        from: Math.max(-1, candles.length - Math.max(32, Math.floor(host.current!.clientWidth / 9))),
        to: candles.length + 3,
      });
  }, [ready, candles, precision, surface]);

  useLayoutEffect(() => {
    if (!ready || surface.current !== ready) return;
    const { chart } = ready,
      up = css("--pos"),
      down = css("--neg");
    const clean: (() => void)[] = [];
    chart.priceScale("right").applyOptions({ scaleMargins: { top: 0.12, bottom: hasVolume && ind.volume !== false ? 0.24 : 0.09 } });
    if (hasVolume && ind.volume !== false) {
      const vol = chart.addSeries(HistogramSeries, {
        priceScaleId: "volume",
        priceFormat: { type: "volume" },
        priceLineVisible: false,
        lastValueVisible: false,
      });
      vol.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
      vol.setData(
        candles.flatMap((c) =>
          c.volume == null ? [] : [{ time: stamp(c.time), value: c.volume, color: (c.close >= c.open ? up : down) + "80" }],
        ),
      );
      clean.push(() => chart.removeSeries(vol));
    }
    const closes = candles.map((c) => c.close);
    const { vwap, relative } = volumeStudies(candles, anchor);
    const atr = ind.atr ? indicators.atr(candles, 14) : [];
    const line = (vals: (number | null)[], color: string, pane = 0) => {
      const series = chart.addSeries(
        LineSeries,
        { color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false },
        pane,
      );
      series.setData(vals.flatMap((v, i) => (v == null ? [] : [{ time: stamp(candles[i]!.time), value: v }])));
      clean.push(() => chart.removeSeries(series));
      return series;
    };
    if (ind.sma20) line(indicators.sma(closes, 20), "#e9b44c");
    if (ind.ema9) line(indicators.ema(closes, 9), "#60a5fa");
    if (ind.ema20) line(indicators.ema(closes, 20), "#c084fc");
    if (ind.ema50) line(indicators.ema(closes, 50), css("--mint"));
    if (ind.ema200) line(indicators.ema(closes, 200), "#f9736c");
    if (hasVolume && (anchor != null || sessionVwap)) line(vwap, "#38bdf8");
    if (ind.bb) {
      const b = indicators.bollinger(closes, 20, 2);
      line(b.upper, "#8b95a7");
      line(b.lower, "#8b95a7");
    }
    if (ind.rsi) {
      const r = line(indicators.rsi(closes, 14), "#a78bfa", 1);
      for (const price of [30, 70])
        r.createPriceLine({ price, color: css("--border-strong"), lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
      chart.panes()[1]?.setHeight(72);
    }
    if (ind.macd) {
      const pane = ind.rsi ? 2 : 1,
        m = indicators.macd(closes, 12, 26, 9);
      const h = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane);
      h.setData(
        m.histogram.flatMap((v, i) => (v == null ? [] : [{ time: stamp(candles[i]!.time), value: v, color: v >= 0 ? up : down }])),
      );
      clean.push(() => chart.removeSeries(h));
      line(m.macd, css("--brand-fg"), pane);
      line(m.signal, "#e9b44c", pane);
      chart.panes()[pane]?.setHeight(72);
    }
    const byTime = new Map(candles.map((c, i) => [c.time, i]));
    const show = (e?: { time?: Time }) => {
      const i = byTime.get(Number(e?.time)) ?? candles.length - 1;
      const c = candles[i]!,
        node = readout.current;
      if (!node) return;
      const values = [c.open, c.high, c.low, c.close].map((v) => v.toFixed(precision));
      if (hasVolume)
        values.push(
          c.volume == null ? "—" : "$" + compact.format(c.volume),
          relative[i] == null ? "—" : relative[i]!.toFixed(2) + "×",
        );
      if (ind.atr) values.push(atr[i]?.toFixed(precision) ?? "—");
      if (hasVolume && (sessionVwap || anchor != null)) values.push(vwap[i]?.toFixed(precision) ?? "—");
      node.style.setProperty("--tick", c.close >= c.open ? up : down);
      node.querySelectorAll("b").forEach((b, k) => {
        b.textContent = values[k] ?? "";
      });
    };
    show();
    chart.subscribeCrosshairMove(show);
    return () => {
      if (surface.current === ready) {
        chart.unsubscribeCrosshairMove(show);
        for (const f of clean.reverse()) f();
      }
    };
  }, [ready, ind, hasVolume, candles, anchor, sessionVwap, precision, surface]);

  useLayoutEffect(() => {
    if (!ready || surface.current !== ready) return;
    const { main } = ready,
      up = css("--pos"),
      down = css("--neg");
    const markers: SeriesMarker<Time>[] = [];
    for (const f of fills.filter((f) => f.assetId === assetId && f.at / 1000 >= candles[0]!.time)) {
      const c = [...candles].reverse().find((c) => c.time <= f.at / 1000);
      if (!c || (seconds && f.at / 1000 >= c.time + seconds)) continue;
      const buy = f.side === "BUY" || f.side === "LONG";
      markers.push({
        time: stamp(c.time),
        position: buy ? "belowBar" : "aboveBar",
        color: buy ? up : down,
        shape: buy ? "arrowUp" : "arrowDown",
        text: f.side + " " + Number(f.quantity).toPrecision(3),
      });
    }
    const plugin = createSeriesMarkers(
      main,
      markers.sort((a, b) => Number(a.time) - Number(b.time)),
    );
    const lines: ReturnType<typeof main.createPriceLine>[] = [];
    const mark = (price: number, title: string, color: string, axis = true) => {
      if (price > 0 && Number.isFinite(price))
        lines.push(main.createPriceLine({ price, title, color, lineWidth: 1, lineStyle: 2, axisLabelVisible: axis }));
    };
    for (const p of perps.filter((p) => p.assetId === assetId && p.status === "OPEN")) {
      mark(+p.entryPrice, "Entry " + p.side, css("--brand-fg"));
      if (p.takeProfit) mark(+p.takeProfit, "TP", up);
      if (p.stopLoss) mark(+p.stopLoss, "SL", down);
    }
    if (ticket) {
      mark(ticket.entry, ticket.label, "#60a5fa", !plan);
      if (ticket.worst) mark(ticket.worst, "Min out price", "#c084fc");
    }
    for (const z of overlay?.zones ?? []) {
      const color = z.kind === "support" ? up : down;
      mark(z.high, z.label, color);
      if (z.low !== z.high) mark(z.low, "", color, false);
    }
    for (const f of overlay?.fib?.levels ?? [])
      mark(
        f.price,
        "Fib " + (100 * f.ratio).toFixed(1) + "% · " + overlay!.fib!.timeframe,
        css("--brand-fg"),
        f.ratio === 0.5 || f.ratio === 0.618,
      );
    if (ind.levels) for (const m of keyLevels(candles, seconds ?? 0, Date.now() / 1000)) mark(m.price, m.title, css("--text-3"), true);
    return () => {
      if (surface.current === ready) {
        plugin.detach();
        for (const l of lines) main.removePriceLine(l);
      }
    };
  }, [ready, candles, assetId, fills, perps, overlay, ticket, !!plan, ind.levels, seconds, surface]);

  const labels = [
    "O",
    "H",
    "L",
    "C",
    ...(hasVolume ? ["Vol", "RVOL"] : []),
    ...(ind.atr ? ["ATR"] : []),
    ...(hasVolume && (anchor != null || sessionVwap) ? [anchor != null ? "AVWAP" : "VWAP"] : []),
  ];
  return (
    <>
      <div className="chart-readout" ref={readout}>
        {labels.map((l) => (
          <span
            key={l}
            title={
              l === "RVOL"
                ? "USD volume vs previous 20 bars. The latest bar may still be forming."
                : l === "Vol"
                  ? "USD volume this candle"
                  : undefined
            }
          >
            {l} <b>—</b>
          </span>
        ))}
        <span className="ml-auto">{data.granularity} candles</span>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div ref={host} className="absolute inset-0" role="img" aria-label={data.label ?? "Price chart"} />
        {ready && (
          <ChartInk
            surface={surface}
            bars={candles}
            drawings={drawings}
            pending={pending}
            plan={plan}
            updatePlan={updatePlan}
            showProfile={!!ind.profile && hasVolume}
          />
        )}
      </div>
    </>
  );
}
