"use client";
import { useEffect, useRef } from "react";
import { createChart, CandlestickSeries, ColorType, type UTCTimestamp } from "lightweight-charts";

/** Candles exactly as the server validated them (closed only). No placeholder: empty input renders nothing. */
export function ResearchChart({ candles, label }: { candles: { t: number; o: number; h: number; l: number; c: number }[]; label: string }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!el.current || !candles.length) return;
    const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const chart = createChart(el.current, { autoSize: true, layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: css("--text-3"), attributionLogo: false }, grid: { vertLines: { color: css("--chart-grid") }, horzLines: { color: css("--chart-grid") } }, timeScale: { timeVisible: true } });
    const s = chart.addSeries(CandlestickSeries, { upColor: css("--pos"), downColor: css("--neg"), wickUpColor: css("--pos"), wickDownColor: css("--neg"), borderVisible: false, priceFormat: { type: "price", precision: candles[0]!.c < 0.01 ? 10 : candles[0]!.c < 1 ? 6 : 2, minMove: candles[0]!.c < 0.01 ? 1e-10 : candles[0]!.c < 1 ? 1e-6 : 0.01 } });
    s.setData(candles.map((x) => ({ time: Math.floor(x.t / 1000) as UTCTimestamp, open: x.o, high: x.h, low: x.l, close: x.c })));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [candles]);
  return <div ref={el} className="h-64 w-full" role="img" aria-label={label} data-testid="research-chart" />;
}
