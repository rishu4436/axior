"use client";
import { useEffect, useRef } from "react";
import { createChart, CandlestickSeries, HistogramSeries, ColorType, type UTCTimestamp } from "lightweight-charts";
import { fmtUsd } from "@/lib/format";

interface Bar { t: number; o: number; h: number; l: number; c: number; v?: number }

function caption(bar: Bar, hasVolume: boolean) {
  const timestamp = new Date(bar.t).toISOString().slice(0, 16).replace("T", " ");
  const price = bar.c < 0.000001 ? `$${bar.c.toPrecision(4)}` : fmtUsd(bar.c);
  const volume = hasVolume ? ` · Volume ${fmtUsd(bar.v, { compact: true })}` : "";
  return `${timestamp} UTC · Close ${price}${volume}`;
}

/** Candles exactly as the server validated them. Only on-chain OHLCV has actual volume per candle. */
export function ResearchChart({ candles, label }: { candles: Bar[]; label: string }) {
  const el = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLDivElement>(null);
  const last = candles.at(-1);
  const hasVolume = candles.some((x) => x.v != null && x.v > 0);
  useEffect(() => {
    if (!el.current || !last) return;
    const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const up = css("--pos"), down = css("--neg");
    const precision = Math.min(12, Math.max(2, 3 - Math.floor(Math.log10(last.c))));
    const chart = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: css("--text-3"), attributionLogo: false, fontSize: 11 },
      grid: { vertLines: { color: css("--chart-grid") }, horzLines: { color: css("--chart-grid") } },
      timeScale: { timeVisible: true },
    });
    const s = chart.addSeries(CandlestickSeries, {
      upColor: up, downColor: down, wickUpColor: up, wickDownColor: down, borderVisible: false,
      priceFormat: { type: "price", precision, minMove: 10 ** -precision },
    });
    const time = (x: Bar) => Math.floor(x.t / 1000) as UTCTimestamp;
    s.setData(candles.map((x) => ({ time: time(x), open: x.o, high: x.h, low: x.l, close: x.c })));
    if (hasVolume) {
      s.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: 0.22 } });
      const volume = chart.addSeries(HistogramSeries, { priceScaleId: "volume", priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false });
      volume.priceScale().applyOptions({ scaleMargins: { top: 0.83, bottom: 0 } });
      volume.setData(candles.flatMap((x) => x.v == null ? [] : [{ time: time(x), value: x.v, color: (x.c >= x.o ? up : down) + "66" }]));
    }
    const byTime = new Map(candles.map((bar) => [time(bar), bar]));
    chart.subscribeCrosshairMove(({ time }) => {
      if (readout.current) readout.current.textContent = caption(typeof time === "number" ? byTime.get(time) ?? last : last, hasVolume);
    });
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [candles, last, hasVolume]);
  return <>
    <div ref={readout} className="num mb-2 text-[11px] text-fg-2">{last && caption(last, hasVolume)}</div>
    <div ref={el} className="h-64 w-full" role="img" aria-label={label} data-testid="research-chart" />
  </>;
}
