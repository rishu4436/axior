"use client";
import { useEffect, useRef, type RefObject } from "react";
import type { Candle } from "@axior/financial-engine";
import type { UTCTimestamp } from "lightweight-charts";
import { profile, type Drawing, type Plan, type Point } from "./chart-model";
import type { Surface } from "./ChartCanvas";
import { fmtUsd } from "@/lib/format";

type Props = {
  surface: RefObject<Surface | null>;
  bars: Candle[];
  drawings: Drawing[];
  pending: Point | null;
  plan: Plan | null;
  updatePlan: (p: Plan) => void;
  showProfile: boolean;
};
const handles = ["entry", "stop", "target"] as const;
type Handle = (typeof handles)[number];
export function ChartInk({ surface, bars, drawings, pending, plan, updatePlan, showProfile }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Handle | null>(null);
  useEffect(() => {
    if (!drawings.length && !plan && !pending && !showProfile) return;
    const el = canvas.current!,
      ctx = el.getContext("2d")!;
    const css = getComputedStyle(document.documentElement);
    const up = css.getPropertyValue("--pos"),
      down = css.getPropertyValue("--neg"),
      accent = css.getPropertyValue("--brand-fg"),
      text = css.getPropertyValue("--text");
    let snapshot = "",
      frame = 0;
    // Track both price-axis scaling and time-axis navigation, including touch gestures.
    function paint() {
      frame = requestAnimationFrame(paint);
      if (!surface.current || document.hidden) return;
      const { chart, main } = surface.current;
      const { width: w, height: h } = chart.paneSize();
      const scale = chart.timeScale(),
        range = scale.getVisibleLogicalRange();
      if (!range || !w || !h) return;
      const y = (v: number) => Number(main.priceToCoordinate(v));
      const x = (t: number) => Number(scale.timeToCoordinate(t as UTCTimestamp));
      const dpr = window.devicePixelRatio || 1;
      const signature = [range.from, range.to, w, h, y(bars[0]!.close), y(0), dpr].join(",");
      if (snapshot === signature) return;
      snapshot = signature;
      el.width = Math.round(w * dpr);
      el.height = Math.round(h * dpr);
      el.style.width = w + "px";
      el.style.height = h + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.font = "11px monospace";
      ctx.lineWidth = 1.3;
      function stroke(x0: number, y0: number, x1: number, y1: number, color: string) {
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
      function label(str: string, left: number, top: number) {
        ctx.fillStyle = text;
        ctx.fillText(str, Math.max(4, Math.min(w - ctx.measureText(str).width - 4, left)), top - 5);
      }
      if (showProfile) {
        const visible = bars.slice(Math.max(0, Math.floor(range.from)), Math.ceil(range.to) + 1);
        for (const bin of profile(visible)) {
          ctx.fillStyle = bin.fraction === 1 ? "#e9b44c85" : "#649afa50";
          ctx.fillRect(0, y(bin.high), bin.fraction * w * 0.18, Math.max(1, y(bin.low) - y(bin.high) - 1));
        }
      }
      for (const { kind, a, b, text: note, crossed } of drawings) {
        const ay = y(a.price);
        if (kind === "line" || kind === "alert") {
          const color = kind === "alert" ? "#e9b44c" : accent;
          stroke(0, ay, w, ay, color);
          label((kind === "alert" ? (crossed ? "Triggered " : "Alert ") : "") + fmtUsd(a.price), 8, ay);
          continue;
        }
        if (scale.timeToCoordinate(a.time as UTCTimestamp) == null) continue;
        const ax = x(a.time);
        if (kind === "note") {
          label(note ?? "", ax, ay);
          continue;
        }
        if (kind === "anchor") {
          stroke(ax, 0, ax, h, "#38bdf8");
          label("AVWAP", ax + 4, 18);
          continue;
        }
        if (!b || scale.timeToCoordinate(b.time as UTCTimestamp) == null) continue;
        const bx = x(b.time),
          by = y(b.price);
        if (kind === "zone") {
          ctx.fillStyle = "#60a5fa26";
          ctx.strokeStyle = "#60a5fa";
          ctx.fillRect(ax, ay, bx - ax, by - ay);
          ctx.strokeRect(ax, ay, bx - ax, by - ay);
        } else if (kind === "fib") {
          for (const ratio of [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]) {
            const level = by + (ay - by) * ratio;
            stroke(ax, level, bx, level, "#a78bfa");
            label((ratio * 100).toFixed(1) + "%", Math.max(ax, bx) + 4, level + 7);
          }
        } else {
          stroke(ax, ay, bx, by, accent);
          if (kind === "measure")
            label(((b.price / a.price - 1) * 100).toFixed(2) + "% · " + Math.round(Math.abs(b.time - a.time) / 60) + "m", bx, by);
        }
      }
      if (pending) {
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(x(pending.time), y(pending.price), 4, 0, Math.PI * 2);
        ctx.fill();
      }
      if (plan) {
        const entry = y(plan.entry);
        // Keep text handles readable even if nearby levels share a pixel or are off scale.
        const order = [...handles].sort((a, b) => y(plan[a]) - y(plan[b]));
        const gap = Math.min(24, (h - 24) / 2);
        let previous = -gap;
        for (const [i, k] of order.entries()) {
          const top = y(plan[k]),
            color = k === "entry" ? "#60a5fa" : k === "stop" ? down : up;
          const handle = el.parentElement?.querySelector<HTMLButtonElement>('[data-handle="' + k + '"]');
          const row = Math.max(previous + gap, Math.max(12, Math.min(h - 12 - (2 - i) * gap, top)));
          previous = row;
          if (handle) {
            handle.style.top = row + "px";
            handle.style.left = Math.max(4, w - 125) + "px";
            handle.title = top < 0 ? "Above visible range" : top > h ? "Below visible range" : "Drag to adjust";
            if (Math.abs(top - row) > 2) stroke(w - 135, top, w - 125, row, color);
          }
          if (k !== "entry") {
            ctx.fillStyle = color;
            ctx.globalAlpha = 0.1;
            ctx.fillRect(w * 0.61, entry, w * 0.39, top - entry);
            ctx.globalAlpha = 1;
          }
          stroke(w * 0.61, top, w, top, color);
        }
      }
    }
    paint();
    return () => {
      cancelAnimationFrame(frame);
      ctx.clearRect(0, 0, el.width, el.height);
    };
  }, [bars, drawings, plan, surface, pending, showProfile]);
  return (
    <div className="pointer-events-none absolute inset-0 z-[2] overflow-hidden">
      <canvas className="absolute left-0 top-0" ref={canvas} aria-hidden />
      {plan &&
        handles.map((k) => (
          <button
            key={k}
            data-handle={k}
            aria-label={"Move plan " + k}
            className={"plan-handle " + k}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = k;
            }}
            onLostPointerCapture={() => {
              drag.current = null;
            }}
            onPointerMove={(e) => {
              if (drag.current !== k || !surface.current) return;
              const price = surface.current.main.coordinateToPrice(e.clientY - canvas.current!.getBoundingClientRect().top);
              if (price && price > 0) updatePlan({ ...plan, [k]: +price.toPrecision(7) });
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                updatePlan({ ...plan, [k]: +(plan[k] * (e.key === "ArrowUp" ? 1.001 : 0.999)).toPrecision(7) });
              }
            }}
          >
            {k} {fmtUsd(plan[k])}
          </button>
        ))}
    </div>
  );
}
